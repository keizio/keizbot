import { updateScheduleSchema } from '@/lib/api-schema';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { computeNextRun } from '@/server/schedules';
import {
  activeOrganizationId,
  deleteSchedule,
  getBot,
  getSchedule,
  updateSchedule,
} from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/** A schedule is visible only while its bot is in the active organization. */
function scopedSchedule(id: string) {
  const schedule = getSchedule(id);
  if (!schedule) return null;
  const bot = getBot(schedule.botId);
  if (!bot || bot.orgId !== activeOrganizationId()) return null;
  return { schedule, bot };
}

export async function PATCH(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  const scoped = scopedSchedule(id);
  if (!scoped) return error('Schedule not found', 404);
  try {
    const input = updateScheduleSchema.parse(await request.json());
    const { schedule } = scoped;
    const timingChanged =
      input.interval !== undefined ||
      input.hour !== undefined ||
      input.minute !== undefined ||
      input.weekday !== undefined;
    // Re-enabling a schedule that waited with a stale slot must not replay the
    // missed slot; start from the next slot after now.
    const reenabled = input.enabled === true && !schedule.enabled;
    const nextRunAt =
      timingChanged || reenabled
        ? computeNextRun(
            {
              interval: input.interval ?? schedule.interval,
              hour: input.hour ?? schedule.hour,
              minute: input.minute ?? schedule.minute,
              weekday: input.weekday ?? schedule.weekday,
            },
            new Date(),
          )
        : schedule.nextRunAt;
    const updated = updateSchedule(id, { ...input, nextRunAt });
    if (!updated) return error('Schedule not found', 404);
    return json({ schedule: updated });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not update the schedule', 400);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!scopedSchedule(id)) return error('Schedule not found', 404);
  deleteSchedule(id);
  return json({ ok: true });
}
