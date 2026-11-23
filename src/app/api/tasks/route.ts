import { getSession } from '@/server/auth/session';
import { json, unauthorized } from '@/server/http';
import { listBots, listTasks } from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getSession();
  if (!user) return unauthorized();
  const bots = listBots();
  return json({
    tasks: bots.flatMap((bot) => listTasks(bot.id).map((task) => ({ ...task, botName: bot.name, avatarSeed: bot.avatarSeed }))),
  });
}
