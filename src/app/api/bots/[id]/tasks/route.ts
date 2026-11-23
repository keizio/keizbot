import { createTaskSchema } from '@/lib/api-schema';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { createTask, getBot, listTasks } from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  return json({ tasks: listTasks(id) });
}

export async function POST(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getBot(id)) return error('Bot not found', 404);
  try {
    const input = createTaskSchema.parse(await request.json());
    const task = createTask({ botId: id, ...input });
    return json({ task, tasks: listTasks(id) }, 201);
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not create task', 400);
  }
}
