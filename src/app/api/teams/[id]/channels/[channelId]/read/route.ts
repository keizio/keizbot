import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import {
  getTeamForActiveOrg,
  markTeamChannelRead,
  resolveTeamChannel,
} from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Params = { params: Promise<{ id: string; channelId: string }> };

/** Clear one channel's unread count for the operator. Idempotent. */
export async function POST(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id, channelId } = await params;
  if (!getTeamForActiveOrg(id)) return error('Team not found', 404);
  if (!resolveTeamChannel(id, channelId)) return error('Channel not found for this team', 404);
  const channel = markTeamChannelRead(id, channelId);
  return json({ channel });
}
