import { getSession } from '@/server/auth/session';
import { error, json, unauthorized } from '@/server/http';
import { activeOrganizationId, getBot, searchMessages } from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request) {
  const user = await getSession();
  if (!user) return unauthorized();
  const params = new URL(request.url).searchParams;
  const query = (params.get('q') ?? '').trim();
  if (query.length < 2) return error('Search needs at least 2 characters', 400);
  if (query.length > 200) return error('Search is limited to 200 characters', 400);
  const botId = params.get('botId') ?? undefined;
  const orgId = activeOrganizationId();
  const bot = botId ? getBot(botId) : null;
  if (botId && (!bot || bot.orgId !== orgId)) return error('Bot not found', 404);
  return json({ query, hits: searchMessages(query, { botId, orgId }) });
}
