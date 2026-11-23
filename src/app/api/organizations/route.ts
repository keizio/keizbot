import { z } from 'zod';
import { getSession } from '@/server/auth/session';
import { ensureSeed } from '@/server/seed';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import {
  activeOrganizationId,
  createOrganization,
  listOrganizations,
  setActiveOrganization,
} from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const createSchema = z.object({ name: z.string().min(1).max(80) });
const switchSchema = z.object({ activeId: z.string().min(1) });

export async function GET() {
  const user = await getSession();
  if (!user) return unauthorized();
  ensureSeed();
  return json({ organizations: listOrganizations(), activeId: activeOrganizationId() });
}

export async function POST(request: Request) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  try {
    const { name } = createSchema.parse(await request.json());
    const organization = createOrganization(name.trim());
    return json({ organization, activeId: organization.id }, 201);
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not create organization', 400);
  }
}

export async function PATCH(request: Request) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  try {
    const { activeId } = switchSchema.parse(await request.json());
    if (!setActiveOrganization(activeId)) return error('Organization not found', 404);
    return json({ activeId });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not switch organization', 400);
  }
}
