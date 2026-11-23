import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { getBot, isWakeOnMail, listMailbox, markMailRead, setWakeOnMail } from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getBot(id)) return error('Bot not found', 404);
  const direction = new URL(request.url).searchParams.get('direction') === 'sent' ? 'sent' : 'inbox';
  const mail = listMailbox(id, direction);
  return json({
    mail,
    unread: direction === 'inbox' ? mail.filter((item) => item.status !== 'read').length : 0,
    wakeOnMail: isWakeOnMail(id),
  });
}

export async function PATCH(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getBot(id)) return error('Bot not found', 404);
  try {
    const body = (await request.json()) as { mailId?: unknown; wakeOnMail?: unknown };
    if (typeof body.wakeOnMail === 'boolean') {
      setWakeOnMail(id, body.wakeOnMail);
      return json({ wakeOnMail: body.wakeOnMail });
    }
    if (typeof body.mailId !== 'string' || !body.mailId) return error('mailId is required', 400);
    const mail = markMailRead(body.mailId, id);
    if (!mail) return error('Mail not found', 404);
    return json({ mail });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not update mail', 400);
  }
}
