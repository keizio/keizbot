import { createBotSchema } from '@/lib/api-schema';
import { newAvatarSeed } from '@/lib/avatar';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { ensureSeed } from '@/server/seed';
import { createBot, listBots } from '@/server/store';
import { resolveSkillInputs } from '@/server/skills';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const user = await getSession();
  if (!user) return unauthorized();
  ensureSeed();
  return json({ bots: listBots() });
}

export async function POST(request: Request) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  try {
    const input = createBotSchema.parse(await request.json());
    const bot = createBot({
      ...input,
      skills: resolveSkillInputs(input.skills),
      avatarSeed: input.avatarSeed || newAvatarSeed(input.name),
    });
    return json({ bot }, 201);
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not create bot', 400);
  }
}
