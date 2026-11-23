import { z } from 'zod';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import {
  getTeamChannel,
  getTeamForActiveOrg,
  updateTeamChannel,
} from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Params = { params: Promise<{ id: string; channelId: string }> };

const patchSchema = z.object({
  name: z.string().min(1).max(80).optional(),
  leadBotId: z.string().max(120).nullable().optional(),
  archived: z.boolean().optional(),
});

export async function PATCH(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id, channelId } = await params;
  if (!getTeamForActiveOrg(id)) return error('Team not found', 404);
  if (!getTeamChannel(id, channelId)) return error('Channel not found for this team', 404);
  try {
    const input = patchSchema.parse(await request.json());
    const channel = updateTeamChannel(id, channelId, input);
    return json({ channel });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Could not update the channel';
    return error(message, /already exists/i.test(message) ? 409 : 400);
  }
}

/**
 * Archiving, not deletion: history stays queryable and a channel can be
 * restored. Deleting a channel would orphan the runs and approvals attached to
 * its messages, and the roadmap promise is that archiving hides, not erases.
 */
export async function DELETE(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id, channelId } = await params;
  if (!getTeamForActiveOrg(id)) return error('Team not found', 404);
  if (!getTeamChannel(id, channelId)) return error('Channel not found for this team', 404);
  try {
    const channel = updateTeamChannel(id, channelId, { archived: true });
    return json({ channel });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not archive the channel', 409);
  }
}
