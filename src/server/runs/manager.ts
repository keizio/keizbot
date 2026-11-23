import type {
  ActiveRunView,
  ApprovalNotice,
  Bot,
  BotStatus,
  Attachment,
  ChatEvent,
  Message,
  QueuedMessage,
  RunStatus,
  TokenUsage,
  ToolCallView,
} from '@/lib/types';
import { buildAgent, mapChunk, mergeToolCall, newerUsage, readUsage } from '../mastra/agent';
import { friendlyError } from '../mastra/provider';
import { streamWithRetry } from '../mastra/retry';
import { attachmentPromptBlock } from '../attachments';
import {
  compactHistory,
  compactionPromptSection,
  type HistoryMessage as ContextHistoryMessage,
} from '../mastra/context';
import { localStream } from '../mastra/local';
import {
  addMessage,
  clearQueue,
  clearQueueScope,
  createRun,
  dequeueMessage,
  enqueueMessage,
  finishRun,
  getBot,
  isQueuePaused,
  listApprovals,
  listBots,
  listMessages,
  listTeamMessages,
  getTeam,
  resolveTeamChannel,
  markInterruptedRuns,
  markMailDelivered,
  pendingApprovalCount,
  queueCount,
  queueCountAll,
  recordRunUsage,
  setQueuePaused as persistQueuePaused,
  setBotState,
  todayTokensForBot,
} from '../store';
import { ensureWorkspace } from '../tools/paths';
import { DAILY_CAP_MESSAGE, capReached } from './cap';
import { ensureScheduleTicker } from '../schedules';
import {
  startDeadline,
  runTimeoutMs,
  timeoutMessage,
  type RunDeadline,
} from './limits';
import {
  addBackgroundNotification,
  scheduleBackgroundStatus,
  writeBackgroundStatus,
} from './background';
import { pruneRunEvents } from './events';
import { publishRunEvent } from './publish';

const MAX_ACTIVE_RUNS = 4;
const MAX_QUEUE_PER_BOT = 10;
/** How far back to read before budgeting tokens. The budget decides what is sent. */
export const HISTORY_SCAN_LIMIT = 400;
/** Hard cap on one assistant reply, so it cannot dominate the next context. */
const MAX_ASSISTANT_CHARS = 200_000;

export class RunBusyError extends Error {
  constructor(
    readonly runId: string,
    readonly reason: 'waiting_approval',
  ) {
    super('This bot is already running');
  }
}

export class RunCapacityError extends Error {
  constructor() {
    super(`At most ${MAX_ACTIVE_RUNS} bots can run at once`);
  }
}

export class QueueFullError extends Error {
  constructor() {
    super(`The queue is full (${MAX_QUEUE_PER_BOT} messages)`);
  }
}

/** A scheduled run may not start once today's tokens have reached the cap. */
export class DailyCapError extends Error {
  constructor() {
    super(DAILY_CAP_MESSAGE);
  }
}

type HistoryMessage = ContextHistoryMessage;

interface ActiveRun {
  runId: string;
  bot: Bot;
  trigger: string;
  abort: AbortController;
  status: BotStatus;
  activity: string;
  startedAt: string;
  teamId?: string | null;
  channelId?: string | null;
  handoffDepth?: number;
  handoffState: { count: number };
  /** Prompt section for turns dropped by the token budget, if any. */
  contextNote: string;
  text: string;
  calls: ToolCallView[];
  failed: boolean;
  cancelled: boolean;
  closed: boolean;
  /** Set when a scheduled run crossed the daily token cap mid-stream. */
  capStopped: boolean;
  capMessage: string | null;
  /** Wall-clock bound; null until startRun has created it. */
  deadline: RunDeadline | null;
  provider: string;
  modelId: string;
  usage: TokenUsage | null;
}

export type StartRunResult =
  | { kind: 'started'; runId: string; userMessage: Message }
  | { kind: 'queued'; item: QueuedMessage; position: number };

class RunManager {
  private readonly active = new Map<string, ActiveRun>();
  private readonly botRun = new Map<string, string>();
  private recovered = false;

  constructor() {
    this.recover();
  }

  // --------------------------------------------------------------- lifecycle

  private recover(): void {
    if (this.recovered) return;
    this.recovered = true;
    pruneRunEvents();
    const interrupted = markInterruptedRuns();
    for (const run of interrupted) {
      addMessage({
        botId: run.botId,
        runId: run.id,
        role: 'system',
        content: 'The previous run was interrupted when keizbot restarted.',
        teamId: run.teamId,
        channelId: run.channelId,
      });
      if (pendingApprovalCount(run.botId) === 0) {
        setBotState(run.botId, 'idle', 'Recovered after restart');
      }
    }
    if (interrupted.length > 0) writeBackgroundStatus(this.getActiveViews());
    else scheduleBackgroundStatus(() => this.getActiveViews());
  }

  private refreshBackground(): void {
    scheduleBackgroundStatus(() => this.getActiveViews());
  }

  /** Public hook for queue edits and other non-run state changes. */
  refreshBackgroundStatus(): void {
    this.refreshBackground();
  }

  // ------------------------------------------------------------------- start

  startRun(
    bot: Bot,
    message: string,
    trigger = 'chat',
    teamId?: string | null,
    handoffDepth = 0,
    attachments: Attachment[] = [],
    channelId?: string | null,
  ): StartRunResult {
    this.recover();
    // Unattended work has a ceiling. Chat and handoff runs are exempt: a person
    // is waiting for them, and they still count towards the same daily total.
    if (trigger === 'schedule') {
      const cap = getBot(bot.id)?.dailyTokenCap ?? bot.dailyTokenCap ?? 0;
      if (capReached(cap, todayTokensForBot(bot.id))) throw new DailyCapError();
    }
    // Every team run belongs to one channel. Resolve before touching history so
    // an id from another team fails here instead of reading the wrong room.
    const channel = teamId ? resolveTeamChannel(teamId, channelId) : null;
    if (teamId && !channel) throw new Error('Channel not found for this team');
    // What the model sees carries the attachment paths; what the operator sees
    // stays the typed message with chips.
    const agentMessage = message + attachmentPromptBlock(attachments);
    const activeId = this.botRun.get(bot.id);
    const current = activeId ? this.active.get(activeId) : undefined;
    if (current) {
      if (current.status === 'waiting_approval') {
        throw new RunBusyError(current.runId, 'waiting_approval');
      }
      if (queueCount(bot.id) >= MAX_QUEUE_PER_BOT) throw new QueueFullError();
      const item = enqueueMessage(bot.id, agentMessage, teamId, handoffDepth, channel?.id);
      this.refreshBackground();
      return { kind: 'queued', item, position: queueCount(bot.id) };
    }

    // A run that paused for approval is finalized and leaves the active map, so
    // the check above misses it. The pending row is the authority: refuse a new
    // run instead of starting a second one beside an unresolved approval.
    const pending = listApprovals(bot.id, 'pending');
    if (pending.length > 0) {
      throw new RunBusyError(pending[0].runId, 'waiting_approval');
    }

    if (isQueuePaused(bot.id)) {
      if (queueCount(bot.id) >= MAX_QUEUE_PER_BOT) throw new QueueFullError();
      const item = enqueueMessage(bot.id, agentMessage, teamId, handoffDepth, channel?.id);
      this.refreshBackground();
      return { kind: 'queued', item, position: queueCount(bot.id) };
    }

    if (this.active.size >= MAX_ACTIVE_RUNS) throw new RunCapacityError();

    // Capture history before the new user message lands in the table. The
    // window is a token budget, not a message count: overdrawn transcripts are
    // compacted into a note instead of silently losing the oldest turns.
    const context = compactHistory(
      teamId
        ? listTeamMessages(teamId, HISTORY_SCAN_LIMIT, channel?.id)
        : listMessages(bot.id, HISTORY_SCAN_LIMIT),
      bot,
    );
    const history: HistoryMessage[] = context.messages;

    const run = createRun(bot.id, trigger, teamId, channel?.id);
    const userMessage = addMessage({
      botId: bot.id,
      runId: run.id,
      role: 'user',
      content: message,
      teamId,
      channelId: channel?.id,
      attachments,
    });
    // A run starting is the recipient actually picking the work up. Receipts
    // are derived from this, not from a row being written.
    markMailDelivered(bot.id);
    setBotState(bot.id, 'running', 'Thinking…');

    const active: ActiveRun = {
      runId: run.id,
      bot,
      trigger,
      abort: new AbortController(),
      status: 'running',
      activity: 'Thinking…',
      startedAt: run.startedAt,
      teamId,
      channelId: channel?.id ?? null,
      handoffDepth,
      handoffState: { count: 0 },
      contextNote: compactionPromptSection(context),
      text: '',
      calls: [],
      failed: false,
      cancelled: false,
      closed: false,
      capStopped: false,
      capMessage: null,
      deadline: null,
      provider: '',
      modelId: '',
      usage: null,
    };
    this.active.set(run.id, active);
    this.botRun.set(bot.id, run.id);
    active.deadline = startDeadline(runTimeoutMs(), () => {
      if (!active.closed) active.abort.abort();
    });
    this.refreshBackground();

    void this.execute(active, history, agentMessage);
    return { kind: 'started', runId: run.id, userMessage };
  }

  private async execute(active: ActiveRun, history: HistoryMessage[], message: string): Promise<void> {
    const { bot, runId } = active;
    try {
      const workspace = ensureWorkspace(bot.id);
      const team = active.teamId ? getTeam(active.teamId) : null;
      const channel = active.teamId ? resolveTeamChannel(active.teamId, active.channelId) : null;
      const channelName = channel?.name ?? '';
      const built = buildAgent(
        bot,
        runId,
        workspace,
        (event) => this.publish(active, event),
        team,
        active.handoffDepth ?? 0,
        active.handoffState,
        {
          signal: active.abort.signal,
          channelId: active.channelId,
          channelName: channelName,
          contextNote: active.contextNote,
          onCommandOutput: (stream, delta) =>
            this.publish(active, { type: 'tool-output', name: 'run_command', stream, delta }),
        },
      );

      this.publish(active, {
        type: 'meta',
        provider: built.providerLabel,
        modelId: built.modelId,
        runId,
        teamId: active.teamId ?? null,
        channelId: active.channelId ?? null,
      });
      this.publish(active, { type: 'state', status: 'running', activity: 'Thinking…' });
      active.provider = built.providerLabel;
      active.modelId = built.modelId;

      if (built.local || !built.agent) {
        for await (const event of localStream(
          bot,
          message,
          built.reason || 'Offline mode is enabled.',
        )) {
          if (active.abort.signal.aborted) {
            active.cancelled = true;
            break;
          }
          this.publish(active, event);
        }
      } else {
        const agent = built.agent;
        const stream = streamWithRetry({
          signal: active.abort.signal,
          open: async () => {
            const output = (await agent.stream(
              [...history, { role: 'user' as const, content: message }] as never,
              { maxSteps: 16, abortSignal: active.abort.signal } as never,
            )) as unknown as { fullStream: AsyncIterable<unknown> };
            return output.fullStream;
          },
          onRetry: ({ attempt, maxAttempts, delayMs, kind }) => {
            const reason = kind === 'rate_limit' ? 'Provider rate limited' : 'Provider request failed';
            this.publish(active, {
              type: 'state',
              status: 'running',
              activity: `${reason}; retrying in ${Math.ceil(delayMs / 1000)}s (attempt ${attempt + 1} of ${maxAttempts})`,
            });
          },
        });

        for await (const chunk of stream) {
          if (active.abort.signal.aborted) break;
          const usage = readUsage(chunk);
          if (usage) {
            active.usage = newerUsage(active.usage, usage);
            if (active.trigger === 'schedule' && this.capCrossed(active)) {
              this.stopForCap(active);
              break;
            }
          }
          const event = mapChunk(chunk);
          if (event) this.publish(active, event);
        }
      }
      if (active.deadline?.timedOut && !active.closed) {
        active.failed = true;
        this.publish(active, { type: 'error', message: timeoutMessage(active.deadline.ms) });
      }
    } catch (cause) {
      if (active.capStopped) {
        // The cap error is already published; the abort below is our own.
      } else if (active.deadline?.timedOut) {
        active.failed = true;
        this.publish(active, { type: 'error', message: timeoutMessage(active.deadline.ms) });
      } else if (active.abort.signal.aborted) {
        active.cancelled = true;
      } else {
        active.failed = true;
        this.publish(active, { type: 'error', message: friendlyError(cause) });
      }
    } finally {
      this.finalize(active);
    }
  }

  /**
   * Today's recorded tokens plus the run's live total. The run row is only
   * written at finalize, so without the live part a cap could be crossed and
   * never noticed until the next run.
   */
  private capCrossed(active: ActiveRun): boolean {
    const cap = getBot(active.bot.id)?.dailyTokenCap ?? 0;
    if (cap <= 0) return false;
    return todayTokensForBot(active.bot.id) + (active.usage?.totalTokens ?? 0) >= cap;
  }

  private stopForCap(active: ActiveRun): void {
    if (active.capStopped) return;
    active.capStopped = true;
    active.capMessage = DAILY_CAP_MESSAGE;
    active.failed = true;
    this.publish(active, { type: 'error', message: DAILY_CAP_MESSAGE });
    active.abort.abort();
  }

  private publish(active: ActiveRun, event: ChatEvent): void {
    if (active.closed && event.type !== 'state' && event.type !== 'done') return;

    if (event.type === 'text') {
      // Cap accumulated assistant text. It is persisted and re-sent as history,
      // so an unbounded reply would poison the next run's context budget.
      if (active.text.length < MAX_ASSISTANT_CHARS) {
        const room = MAX_ASSISTANT_CHARS - active.text.length;
        active.text += event.delta.slice(0, room);
      }
    }
    if (event.type === 'tool') mergeToolCall(active.calls, event);
    if (event.type === 'tool-output') {
      const target = [...active.calls]
        .reverse()
        .find((call) => call.name === event.name && call.status === 'running');
      if (target) {
        const key = event.stream;
        target[key] = `${target[key] ?? ''}${event.delta}`;
        if ((target[key]?.length ?? 0) > 200_000) {
          target[key] = target[key]!.slice(0, 200_000);
          target.outputTruncated = true;
        }
      }
    }
    if (event.type === 'approval') {
      const target = [...active.calls]
        .reverse()
        .find((call) => call.name === event.approval.toolName && call.status === 'running');
      if (target) {
        target.status = 'pending_approval';
        target.approvalId = event.approval.id;
      }
      addBackgroundNotification(
        'approval',
        `${active.bot.name} needs approval`,
        event.approval.summary,
      );
    }
    if (event.type === 'state') {
      active.status = event.status;
      active.activity = event.activity;
    }
    if (event.type === 'error') active.failed = true;

    publishRunEvent(active.runId, event);
    if (event.type !== 'text' && event.type !== 'tool') this.refreshBackground();
  }

  // ------------------------------------------------------------------ finish

  private finalize(active: ActiveRun): void {
    if (active.closed) return;
    active.deadline?.clear();
    const { bot, runId } = active;
    // A bot can be deleted while a tool is still running. Do not insert
    // messages or approvals against a row that no longer exists.
    if (!getBot(bot.id)) {
      active.closed = true;
      this.active.delete(runId);
      if (this.botRun.get(bot.id) === runId) this.botRun.delete(bot.id);
      writeBackgroundStatus(this.getActiveViews());
      return;
    }
    const timedOut = active.deadline?.timedOut ?? false;
    const cancelled = !timedOut && !active.capStopped && (active.cancelled || active.abort.signal.aborted);
    // The DB is authoritative: an operator can approve before the model loop
    // emits its last token. A stale in-memory counter would mark the bot as
    // waiting forever.
    const pending = listApprovals(bot.id, 'pending').length;
    const status: RunStatus =
      pending > 0
        ? 'waiting_approval'
        : timedOut || active.failed
          ? 'failed'
          : cancelled
            ? 'cancelled'
            : 'done';
    // A cap stop is a failed run, not a broken bot: it returns to idle so the
    // next scheduled slot can be considered (and refused) cleanly.
    const botStatus: BotStatus =
      status === 'waiting_approval'
        ? 'waiting_approval'
        : active.capStopped
          ? 'idle'
          : status === 'failed'
            ? 'error'
            : 'idle';
    const activity =
      status === 'waiting_approval'
        ? 'Waiting for approval'
        : active.capStopped
          ? 'Daily token cap reached'
          : status === 'failed'
            ? timedOut
              ? 'Run timed out'
              : 'Run failed'
            : status === 'cancelled'
              ? 'Run cancelled'
              : 'Ready for a task';

    const assistantText = active.capStopped
      ? active.text.trim() || active.capMessage || DAILY_CAP_MESSAGE
      : active.text.trim() ||
        (active.calls.length > 0
          ? 'Worked on the task. Open the tool cards for details.'
          : timedOut
            ? 'Run stopped before it finished.'
            : cancelled
              ? 'Run cancelled.'
              : 'No response.');

    const runError = active.capStopped
      ? active.capMessage ?? DAILY_CAP_MESSAGE
      : timedOut
        ? timeoutMessage(active.deadline?.ms ?? 0)
        : active.failed
          ? 'Agent run failed'
          : '';

    addMessage({
      botId: bot.id,
      runId,
      role: 'assistant',
      content: assistantText,
      toolCalls: active.calls,
      teamId: active.teamId,
      channelId: active.channelId,
      authorBotId: bot.id,
    });
    recordRunUsage(runId, {
      provider: active.provider || null,
      modelId: active.modelId || null,
      usage: active.usage,
    });
    finishRun(runId, status, assistantText.slice(0, 300), runError);
    setBotState(bot.id, botStatus, activity);

    if (status === 'done') {
      addBackgroundNotification('done', `${bot.name} finished`, assistantText.slice(0, 140));
    } else if (status === 'failed') {
      addBackgroundNotification('failed', `${bot.name} failed`, assistantText.slice(0, 140));
    }

    // Publish the terminal state while the run is still in the active map, then
    // remove it so the tray and indicator see the run end immediately.
    this.publish(active, { type: 'state', status: botStatus, activity });
    this.publish(active, {
      type: 'done',
      runId,
      ...(active.usage ? { usage: active.usage } : {}),
    });
    active.closed = true;

    this.active.delete(runId);
    if (this.botRun.get(bot.id) === runId) this.botRun.delete(bot.id);
    writeBackgroundStatus(this.getActiveViews());

    // Give the client a beat to finish its own done handler before the next
    // queued run becomes active; its events are replayable either way.
    if (status === 'done') {
      setTimeout(() => this.drainQueue(bot.id), 80);
    }
  }

  // ------------------------------------------------------------------- queue

  drainQueue(botId: string): void {
    this.recover();
    if (isQueuePaused(botId)) return;
    const activeId = this.botRun.get(botId);
    if (activeId && this.active.has(activeId)) return;
    if (this.active.size >= MAX_ACTIVE_RUNS) return;
    if (listApprovals(botId, 'pending').length > 0) return;

    const bot = getBot(botId);
    if (!bot) {
      clearQueue(botId);
      this.refreshBackground();
      return;
    }
    const item = dequeueMessage(botId);
    if (!item) {
      this.refreshBackground();
      return;
    }
    try {
      this.startRun(bot, item.content, 'queue', item.teamId, item.handoffDepth ?? 0, [], item.channelId);
    } catch {
      // Capacity or a race: put the message back so it is not lost.
      enqueueMessage(botId, item.content, item.teamId, item.handoffDepth ?? 0, item.channelId);
      this.refreshBackground();
    }
  }

  setQueuePaused(botId: string, paused: boolean): void {
    persistQueuePaused(botId, paused);
    this.refreshBackground();
    if (!paused) this.drainQueue(botId);
  }

  // ------------------------------------------------------------------ cancel

  cancelRun(runId: string, clearQueued = true): boolean {
    const active = this.active.get(runId);
    if (!active) return false;
    active.cancelled = true;
    if (clearQueued) clearQueueScope(active.bot.id, active.teamId ?? null, active.channelId ?? null);
    active.abort.abort();
    this.refreshBackground();
    return true;
  }

  cancelTeamRuns(teamId: string): number {
    let cancelled = 0;
    for (const active of this.active.values()) {
      if (active.teamId !== teamId) continue;
      active.cancelled = true;
      active.abort.abort();
      clearQueueScope(active.bot.id, teamId);
      cancelled += 1;
    }
    this.refreshBackground();
    return cancelled;
  }

  async waitForTeamRuns(teamId: string, timeoutMs = 5000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (![...this.active.values()].some((active) => active.teamId === teamId)) return true;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return ![...this.active.values()].some((active) => active.teamId === teamId);
  }

  async waitForBotIdle(botId: string, timeoutMs = 5000): Promise<boolean> {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      if (!this.botRun.has(botId) && ![...this.active.values()].some((active) => active.bot.id === botId)) {
        return true;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    return !this.botRun.has(botId) && ![...this.active.values()].some((active) => active.bot.id === botId);
  }

  cancelBot(botId: string): void {
    const runId = this.botRun.get(botId);
    if (runId) this.cancelRun(runId, true);
    clearQueue(botId);
    this.refreshBackground();
  }

  abortAllForTests(): void {
    for (const active of this.active.values()) {
      active.cancelled = true;
      active.abort.abort();
    }
  }

  // ------------------------------------------------------------------- views

  getActiveViews(): ActiveRunView[] {
    return [...this.active.values()].map((active) => ({
      runId: active.runId,
      botId: active.bot.id,
      botName: active.bot.name,
      avatarSeed: active.bot.avatarSeed,
      status: active.status === 'waiting_approval' ? 'waiting_approval' : 'running',
      activity: active.activity,
      startedAt: active.startedAt,
      channelId: active.channelId ?? null,
    }));
  }

  getActiveRunForBot(botId: string): { id: string; status: RunStatus } | null {
    const runId = this.botRun.get(botId);
    const active = runId ? this.active.get(runId) : undefined;
    return active
      ? {
          id: active.runId,
          status: active.status === 'waiting_approval' ? 'waiting_approval' : 'running',
        }
      : null;
  }

  getActiveRunForTeamBot(
    botId: string,
    teamId: string,
  ): { id: string; status: RunStatus; channelId: string | null } | null {
    const runId = this.botRun.get(botId);
    const active = runId ? this.active.get(runId) : undefined;
    if (!active || active.teamId !== teamId) return null;
    return {
      id: active.runId,
      status: active.status === 'waiting_approval' ? 'waiting_approval' : 'running',
      channelId: active.channelId ?? null,
    };
  }

  getSnapshot(): {
    runs: ActiveRunView[];
    approvals: ApprovalNotice[];
    queued: number;
  } {
    this.recover();
    const bots = listBots();
    const approvals: ApprovalNotice[] = [];
    for (const bot of bots) {
      const pending = listApprovals(bot.id, 'pending');
      if (pending.length > 0) {
        approvals.push({
          botId: bot.id,
          botName: bot.name,
          avatarSeed: bot.avatarSeed,
          count: pending.length,
          summary: pending[0].summary,
        });
      }
    }
    return {
      runs: this.getActiveViews(),
      approvals,
      queued: queueCountAll(),
    };
  }
}

declare global {
  // eslint-disable-next-line no-var
  var __keizbotRunManager: RunManager | undefined;
}

export function getRunManager(): RunManager {
  const existing = globalThis.__keizbotRunManager;
  // During Next dev HMR the global singleton can outlive the class shape. If a
  // newly used lifecycle method is missing, replace the stale instance.
  if (!existing || typeof existing.waitForBotIdle !== 'function' || typeof existing.waitForTeamRuns !== 'function') {
    globalThis.__keizbotRunManager = new RunManager();
  }
  // Lazily start the one scheduler pass loop with the run layer. It is a no-op
  // under NODE_ENV=test and behind a globalThis guard in dev.
  ensureScheduleTicker();
  return globalThis.__keizbotRunManager!;
}

export function resetRunManagerForTests(): void {
  globalThis.__keizbotRunManager?.abortAllForTests();
  globalThis.__keizbotRunManager = undefined;
}
