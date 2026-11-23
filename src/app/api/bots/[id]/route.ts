import { updateBotSchema } from '@/lib/api-schema';
import { getSession } from '@/server/auth/session';
import { workspaceRootForBot } from '@/server/db';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { getRunManager } from '@/server/runs/manager';
import { resolveSkillInputs } from '@/server/skills';
import {
  deleteBot,
  getBot,
  isQueuePaused,
  listApprovals,
  listQueue,
  listRuns,
  listTasks,
  moveBotToTeam,
  replaceSkills,
  taskCounts,
  updateBot,
  activeOrganizationId,
} from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  const bot = getBot(id);
  if (!bot) return error('Bot not found', 404);
  return json({
    bot,
    workspace: workspaceRootForBot(id),
    tasks: listTasks(id),
    runs: listRuns(id),
    approvals: listApprovals(id, 'pending'),
    queue: listQueue(id),
    queuePaused: isQueuePaused(id),
    activeRun: getRunManager().getActiveRunForBot(id),
    counts: taskCounts(id),
  });
}

export async function PATCH(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  const current = getBot(id);
  if (!current || current.orgId !== activeOrganizationId()) return error('Bot not found', 404);
  try {
    const input = updateBotSchema.parse(await request.json());
    const { skills, teamId, ...patch } = input;
    if (teamId !== undefined && !moveBotToTeam(id, teamId)) {
      return error('Team must belong to this organization', 400);
    }
    const bot = updateBot(id, patch);
    if (skills) replaceSkills(id, resolveSkillInputs(skills));
    return json({ bot: getBot(id) ?? bot });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not update bot', 400);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getBot(id)) return error('Bot not found', 404);
  const manager = getRunManager();
  manager.cancelBot(id);
  if (!(await manager.waitForBotIdle(id))) {
    return error('This agent still has an active run. Try deleting it again.', 409);
  }
  deleteBot(id);
  return json({ ok: true });
}
