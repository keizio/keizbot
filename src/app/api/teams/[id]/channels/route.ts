import { z } from 'zod';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import {
  createTeamChannel,
  getTeamForActiveOrg,
  listTeamChannels,
} from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Params = { params: Promise<{ id: string }> };

const createSchema = z.object({
  name: z.string().min(1).max(80),
  leadBotId: z.string().max(120).nullable().optional(),
});

export async function GET(_request: Request, { params }: Params) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getTeamForActiveOrg(id)) return error('Team not found', 404);
  const all = listTeamChannels(id, { includeArchived: true });
  return json({
    channels: all.filter((channel) => !channel.archived),
    archivedChannels: all.filter((channel) => channel.archived),
  });
}

export async function POST(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getTeamForActiveOrg(id)) return error('Team not found', 404);
  try {
    const input = createSchema.parse(await request.json());
    const channel = createTeamChannel({
      teamId: id,
      name: input.name,
      leadBotId: input.leadBotId ?? null,
    });
    return json({ channel }, 201);
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : 'Could not create the channel';
    return error(message, /already exists/i.test(message) ? 409 : 400);
  }
}
