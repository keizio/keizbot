import { getSession } from '@/server/auth/session';
import { json, unauthorized } from '@/server/http';
import { ensureSeed } from '@/server/seed';
import { activeOrganizationId, getOrganization, listApprovals, listBots, listRuns, listTasks, listTeams } from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getSession();
  if (!user) return unauthorized();
  ensureSeed();
  const bots = listBots();
  const teams = listTeams();
  const organization = getOrganization(activeOrganizationId());
  const tasks = Object.fromEntries(bots.map((bot) => [bot.id, listTasks(bot.id)]));
  const runs = Object.fromEntries(bots.map((bot) => [bot.id, listRuns(bot.id, 4)]));
  const approvals = Object.fromEntries(
    bots.map((bot) => [bot.id, listApprovals(bot.id, 'pending')]),
  );
  const allTasks = Object.values(tasks).flat();
  return json({
    bots,
    teams,
    organization,
    tasks,
    runs,
    approvals,
    stats: {
      bots: bots.length,
      running: bots.filter((bot) => bot.status === 'running').length,
      needsYou: bots.filter((bot) => bot.status === 'waiting_approval').length,
      openTasks: allTasks.filter((task) => !['done', 'cancelled'].includes(task.status)).length,
      doneTasks: allTasks.filter((task) => task.status === 'done').length,
    },
  });
}
