import { z } from 'zod';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import {
  QueueFullError,
  RunBusyError,
  RunCapacityError,
  getRunManager,
} from '@/server/runs/manager';
import { channelLead, getTeamForActiveOrg, listTeamMembers, resolveTeamChannel } from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Params = { params: Promise<{ id: string }> };
const bodySchema = z.object({
  message: z.string().min(1).max(20_000),
  targetBotId: z.string().optional(),
  channelId: z.string().max(120).optional(),
});

export async function POST(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  const team = getTeamForActiveOrg(id);
  if (!team) return error('Team not found', 404);
  const members = listTeamMembers(id);
  if (!members.length) return error('Add an agent to the team first', 409);
  try {
    const input = bodySchema.parse(await request.json());
    const channel = resolveTeamChannel(team.id, input.channelId);
    if (!channel) return error('Channel not found for this team', 404);
    if (channel.archived) return error(`#${channel.name} is archived. Unarchive it before posting.`, 409);
    const mentions = [...input.message.matchAll(/@([^\s@]+)/g)].map((match) => match[1].toLowerCase());
    const named = members.filter((bot) => mentions.includes(bot.name.toLowerCase()));
    // One mention targets that member. Several mentions are a roster-wide
    // instruction, so the channel lead owns the reply and can hand off.
    // A channel may override the team lead; routing is otherwise unchanged.
    const lead = channelLead(team.id, channel);
    const mentioned = named.length === 1 ? named[0] : null;
    const target = (named.length > 1
      ? members.find((bot) => bot.id === lead) ?? members[0]
      : mentioned
        ?? (input.targetBotId ? members.find((bot) => bot.id === input.targetBotId) : undefined)
        ?? members.find((bot) => bot.id === lead)
        ?? members[0]);
    if (!target) return error('Target agent is not a member of this team', 400);
    const result = getRunManager().startRun(
      target,
      input.message,
      'team',
      team.id,
      0,
      [],
      channel.id,
    );
    return json(
      {
        ...result,
        channel: { id: channel.id, name: channel.name },
        target: { id: target.id, name: target.name, avatarSeed: target.avatarSeed },
      },
      result.kind === 'queued' ? 202 : 201,
    );
  } catch (cause) {
    if (cause instanceof RunBusyError) {
      return json(
        {
          error: 'This agent is waiting for approval. Approve or reject the pending action first.',
          reason: 'waiting_approval',
          runId: cause.runId,
        },
        409,
      );
    }
    if (cause instanceof RunCapacityError) {
      return json({ error: cause.message, code: 'capacity' }, 429);
    }
    if (cause instanceof QueueFullError) {
      return json({ error: cause.message, code: 'queue_full' }, 429);
    }
    return error(cause instanceof Error ? cause.message : 'Could not send team message', 500);
  }
}
