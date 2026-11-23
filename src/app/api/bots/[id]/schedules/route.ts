import { createScheduleSchema } from '@/lib/api-schema';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { computeNextRun, ensureScheduleTicker } from '@/server/schedules';
import {
  activeOrganizationId,
  createSchedule,
  getBot,
  getTeamChannel,
  listSchedules,
  ScheduleLimitError,
} from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  const bot = getBot(id);
  if (!bot || bot.orgId !== activeOrganizationId()) return error('Bot not found', 404);
  ensureScheduleTicker();
  return json({ schedules: listSchedules(id) });
}

export async function POST(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  const bot = getBot(id);
  if (!bot || bot.orgId !== activeOrganizationId()) return error('Bot not found', 404);
  ensureScheduleTicker();
  try {
    const input = createScheduleSchema.parse(await request.json());
    let channelId: string | null = null;
    // A direct bot has no team, so a channel id would be meaningless. Ignore it
    // rather than storing a room that can never resolve.
    if (bot.teamId && input.channelId) {
      const channel = getTeamChannel(bot.teamId, input.channelId);
      if (!channel) return error('Channel not found for this team', 400);
      channelId = channel.id;
    }
    const schedule = createSchedule({
      botId: bot.id,
      channelId,
      prompt: input.prompt,
      interval: input.interval,
      hour: input.hour,
      minute: input.minute,
      weekday: input.weekday,
      nextRunAt: computeNextRun(input, new Date()),
    });
    return json({ schedule }, 201);
  } catch (cause) {
    if (cause instanceof ScheduleLimitError) return error(cause.message, 409);
    return error(cause instanceof Error ? cause.message : 'Could not create the schedule', 400);
  }
}
