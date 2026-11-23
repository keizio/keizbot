import { z } from 'zod';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { getOrganization, updateOrganization } from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Params = { params: Promise<{ id: string }> };

export async function GET(_request: Request, { params }: Params) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  const organization = getOrganization(id);
  return organization ? json({ organization }) : error('Organization not found', 404);
}

export async function PATCH(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  try {
    const { name } = z.object({ name: z.string().min(1).max(80) }).parse(await request.json());
    const organization = updateOrganization(id, name.trim());
    return organization ? json({ organization }) : error('Organization not found', 404);
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not update organization', 400);
  }
}
