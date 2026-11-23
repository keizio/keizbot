import { z } from 'zod';
import { getSession } from '@/server/auth/session';
import { draftAgent } from '@/server/agents/draft';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const bodySchema = z.object({
  description: z.string().min(8).max(2000),
});

export async function POST(request: Request) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  try {
    const { description } = bodySchema.parse(await request.json());
    return json(await draftAgent(description.trim()));
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not draft the agent', 400);
  }
}
