import { approvalSchema } from '@/lib/api-schema';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, unauthorized } from '@/server/http';
import { getRunManager } from '@/server/runs/manager';
import {
  addMessage,
  claimApproval,
  getApproval,
  getBot,
  getRun,
  listApprovals,
  resolveApproval,
  setBotState,
  settleRunAfterApproval,
  updateApprovalToolCall,
} from '@/server/store';
import { executeApprovedAction } from '@/server/tools';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

type ApprovalEvent =
  | { type: 'start'; toolName: string; summary: string }
  | { type: 'stdout'; data: string }
  | { type: 'stderr'; data: string }
  | { type: 'result'; result: unknown }
  | { type: 'error'; message: string };

/** Stream the execution of an approved command back to the approval card. */
export async function POST(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  const approval = getApproval(id);
  if (!approval) return error('Approval not found', 404);
  if (approval.status !== 'pending') return error('Approval already resolved', 409);
  const bot = getBot(approval.botId);
  if (!bot) return error('Bot not found', 404);

  let approved = false;
  try {
    approved = approvalSchema.parse(await request.json()).approved;
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Approval decision is required', 400);
  }
  if (!approved) return error('Use the JSON approval route to reject', 400);
  // Claim before streaming so a concurrent approve cannot run the action twice.
  if (!claimApproval(id, 'approved')) return error('Approval already resolved', 409);

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (event: ApprovalEvent) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`${JSON.stringify(event)}\n`));
        } catch {
          closed = true;
        }
      };
      const run = getRun(approval.runId);
      const stdout: string[] = [];
      const stderr: string[] = [];
      const append = (target: 'stdout' | 'stderr', text: string) => {
        const buffer = target === 'stdout' ? stdout : stderr;
        buffer.push(text);
        const joined = buffer.join('');
        if (joined.length > 200_000) {
          buffer.length = 0;
          buffer.push(joined.slice(0, 200_000));
        }
        send({ type: target, data: text });
      };

      send({ type: 'start', toolName: approval.toolName, summary: approval.summary });
      try {
        const result = await executeApprovedAction(bot, approval.toolName, approval.args, {
          onOutput: append,
          channelId: run?.channelId ?? null,
        });
        resolveApproval(id, 'approved', result);
        updateApprovalToolCall(approval.runId, id, {
          status: 'done',
          result,
          stdout: stdout.join('') || undefined,
          stderr: stderr.join('') || undefined,
          outputTruncated: stdout.join('').length >= 200_000 || stderr.join('').length >= 200_000,
        });
        const remaining = listApprovals(bot.id, 'pending').length;
        setBotState(
          bot.id,
          remaining > 0 ? 'waiting_approval' : 'idle',
          remaining > 0 ? `Waiting for approval · ${remaining} pending` : 'Approval executed',
        );
        const preview = JSON.stringify(result).slice(0, 2000);
        addMessage({
          botId: bot.id,
          runId: approval.runId,
          role: 'system',
          content: `Operator approved: ${approval.summary}\n\nResult:\n\`\`\`json\n${preview}\n\`\`\``,
          teamId: run?.teamId ?? null,
          channelId: run?.channelId ?? null,
        });
        settleRunAfterApproval(approval.runId, `Operator approved: ${approval.summary}`);
        if (remaining === 0) getRunManager().drainQueue(bot.id);
        getRunManager().refreshBackgroundStatus();
        send({ type: 'result', result });
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        resolveApproval(id, 'approved', { error: message });
        updateApprovalToolCall(approval.runId, id, {
          status: 'error',
          result: { error: message },
          stdout: stdout.join('') || undefined,
          stderr: stderr.join('') || undefined,
        });
        settleRunAfterApproval(approval.runId, `Approved action failed: ${message}`, 'failed');
        setBotState(bot.id, 'error', 'Approved action failed');
        getRunManager().refreshBackgroundStatus();
        send({ type: 'error', message });
      } finally {
        closed = true;
        try {
          controller.close();
        } catch {
          // The client may already have disconnected.
        }
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'application/x-ndjson; charset=utf-8',
      'Cache-Control': 'no-store, no-transform',
      'X-Accel-Buffering': 'no',
    },
  });
}
