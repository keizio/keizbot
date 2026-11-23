import { getSession } from '@/server/auth/session';
import { error, json, unauthorized } from '@/server/http';
import { skillPreview } from '@/server/skills';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ slug: string }> };

export async function GET(_request: Request, { params }: Params) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { slug } = await params;
  const result = skillPreview(slug);
  if (!result) return error('Skill not found', 404);
  return json(result);
}
