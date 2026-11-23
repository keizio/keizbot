import { z } from 'zod';
import { getSession } from '@/server/auth/session';
import { ensureSeed } from '@/server/seed';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { activeOrganizationId, createTeam, listTeams } from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const teamSchema = z.object({
  name: z.string().min(1).max(80),
  description: z.string().max(400).default(''),
  avatarSeed: z.string().max(80).optional(),
  leadBotId: z.string().nullable().optional(),
  workspaceMode: z.enum(['per_agent', 'shared']).default('per_agent'),
  memberIds: z.array(z.string()).max(100).default([]),
});

export async function GET() {
  const user = await getSession();
  if (!user) return unauthorized();
  ensureSeed();
  return json({ teams: listTeams(), orgId: activeOrganizationId() });
}

export async function POST(request: Request) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  try {
    const input = teamSchema.parse(await request.json());
    const team = createTeam(input);
    return json({ team }, 201);
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not create team', 400);
  }
}
