import { z } from 'zod';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { getRunManager } from '@/server/runs/manager';
import {
  deleteTeam,
  getTeamForActiveOrg,
  isQueuePaused,
  listTeamApprovals,
  listTeamChannels,
  listTeamMembers,
  listTeamMessages,
  listTeamQueue,
  listTeamRuns,
  listTeamTasks,
  markTeamChannelRead,
  resolveTeamChannel,
  updateTeam,
} from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  const team = getTeamForActiveOrg(id);
  if (!team) return error('Team not found', 404);
  const requested = new URL(request.url).searchParams.get('channelId');
  const channel = resolveTeamChannel(id, requested);
  if (!channel) return error('Channel not found for this team', 404);
  // Opening a channel is reading it: clear its unread count, then report the
  // current counts for the others.
  markTeamChannelRead(id, channel.id);
  const members = listTeamMembers(id);
  const channels = listTeamChannels(id);
  return json({
    team,
    members,
    tasks: listTeamTasks(id),
    runs: listTeamRuns(id),
    approvals: listTeamApprovals(id, channel.id),
    channels,
    archivedChannels: listTeamChannels(id, { includeArchived: true }).filter((entry) => entry.archived),
    channelId: channel.id,
    messages: listTeamMessages(id, 200, channel.id),
    queue: listTeamQueue(id, channel.id),
    queuePaused: Object.fromEntries(members.map((bot) => [bot.id, isQueuePaused(bot.id)])),
    activeRuns: members.map((bot) => ({
      botId: bot.id,
      active: getRunManager().getActiveRunForTeamBot(bot.id, id),
    })),
  });
}

const patchSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  description: z.string().max(400).optional(),
  avatarSeed: z.string().max(80).optional(),
  leadBotId: z.string().nullable().optional(),
  workspaceMode: z.enum(['per_agent', 'shared']).optional(),
  memberIds: z.array(z.string()).max(100).optional(),
});

export async function PATCH(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getTeamForActiveOrg(id)) return error('Team not found', 404);
  try {
    const input = patchSchema.parse(await request.json());
    const team = updateTeam(id, input);
    return json({ team });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not update team', 400);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getTeamForActiveOrg(id)) return error('Team not found', 404);
  const manager = getRunManager();
  manager.cancelTeamRuns(id);
  if (!(await manager.waitForTeamRuns(id))) {
    return error('This team still has an active run. Stop it and try again.', 409);
  }
  deleteTeam(id);
  return json({ ok: true });
}
