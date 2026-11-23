import { approvalSchema } from '@/lib/api-schema';
import type { Bot } from '@/lib/types';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import {
  addMessage,
  claimApproval,
  getApproval,
  getBot,
  finishRun,
  getRun,
  listApprovals,
  resolveApproval,
  setBotState,
  settleRunAfterApproval,
  updateApprovalToolCall,
} from '@/server/store';
import { executeApprovedAction } from '@/server/tools';
import { getRunManager } from '@/server/runs/manager';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  const approval = getApproval(id);
  if (!approval) return error('Approval not found', 404);
  if (approval.status !== 'pending') return error('Approval already resolved', 409);
  const bot = getBot(approval.botId) as Bot | null;
  if (!bot) return error('Bot not found', 404);

  let approved: boolean;
  try {
    approved = approvalSchema.parse(await request.json()).approved;
  } catch (cause) {
    // A malformed body is not a decision: leave the approval pending.
    return error(cause instanceof Error ? cause.message : 'Invalid approval request', 400);
  }

  // Claim the decision before doing any work. Without this, two concurrent
  // approvals both pass the pending check above and execute the action twice.
  if (!claimApproval(id, approved ? 'approved' : 'rejected')) {
    return error('Approval already resolved', 409);
  }

  const run = getRun(approval.runId);
  try {
    if (!approved) {
      resolveApproval(id, 'rejected', { message: 'Rejected by operator' });
      const remaining = listApprovals(bot.id, 'pending').length;
      setBotState(
        bot.id,
        remaining > 0 ? 'waiting_approval' : 'idle',
        remaining > 0 ? `Waiting for approval · ${remaining} pending` : 'Approval rejected',
      );
      addMessage({
        botId: bot.id,
        runId: approval.runId,
        role: 'system',
        content: `Operator rejected: ${approval.summary}`,
        teamId: run?.teamId ?? null,
        channelId: run?.channelId ?? null,
      });
      settleRunAfterApproval(approval.runId, `Operator rejected: ${approval.summary}`);
      if (remaining === 0) {
        getRunManager().drainQueue(bot.id);
      }
      getRunManager().refreshBackgroundStatus();
      return json({ approval: getApproval(id) });
    }

    const result = await executeApprovedAction(bot, approval.toolName, approval.args, {
      channelId: run?.channelId ?? null,
    });
    resolveApproval(id, 'approved', result);
    updateApprovalToolCall(approval.runId, id, { status: 'done', result });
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
    if (remaining === 0) {
      getRunManager().drainQueue(bot.id);
    }
    getRunManager().refreshBackgroundStatus();
    return json({ approval: getApproval(id), result });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    resolveApproval(id, 'approved', { error: message });
    // The run stays waiting forever otherwise: the manager already finalized it
    // before this approval was decided.
    settleRunAfterApproval(approval.runId, `Approved action failed: ${message}`, 'failed');
    setBotState(bot.id, 'error', 'Approved action failed');
    getRunManager().refreshBackgroundStatus();
    return error(message, 400);
  }
}
