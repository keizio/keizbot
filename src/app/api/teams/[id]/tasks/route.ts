import { z } from 'zod';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { createTeamTask, getTeamForActiveOrg, listTeamTasks } from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Params = { params: Promise<{ id: string }> };
const bodySchema = z.object({
  title: z.string().min(1).max(200),
  detail: z.string().max(4000).default(''),
  status: z.enum(['pending', 'in_progress', 'blocked', 'done', 'cancelled']).default('pending'),
  priority: z.enum(['low', 'normal', 'high']).default('normal'),
  assigneeBotId: z.string().nullable().optional(),
});

export async function GET(_request: Request, { params }: Params) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getTeamForActiveOrg(id)) return error('Team not found', 404);
  return json({ tasks: listTeamTasks(id) });
}

export async function POST(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getTeamForActiveOrg(id)) return error('Team not found', 404);
  try {
    const input = bodySchema.parse(await request.json());
    const task = createTeamTask(id, input);
    return json({ task }, 201);
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not create team task', 400);
  }
}
