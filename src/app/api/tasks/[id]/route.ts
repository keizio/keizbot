import { updateTaskSchema } from '@/lib/api-schema';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { deleteTask, getTask, listTasks, updateTask } from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function PATCH(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  const current = getTask(id);
  if (!current) return error('Task not found', 404);
  try {
    const patch = updateTaskSchema.parse(await request.json());
    const task = updateTask(id, patch);
    return json({ task, tasks: listTasks(current.botId) });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not update task', 400);
  }
}

export async function DELETE(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  const current = getTask(id);
  if (!current) return error('Task not found', 404);
  deleteTask(id);
  return json({ ok: true, tasks: listTasks(current.botId) });
}
