import { getSession } from '@/server/auth/session';
import { error, json, unauthorized } from '@/server/http';
import { getTeamForActiveOrg, listTeamMessages, resolveTeamChannel } from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getTeamForActiveOrg(id)) return error('Team not found', 404);
  const channel = resolveTeamChannel(id, new URL(request.url).searchParams.get('channelId'));
  if (!channel) return error('Channel not found for this team', 404);
  return json({ channelId: channel.id, messages: listTeamMessages(id, 200, channel.id) });
}
