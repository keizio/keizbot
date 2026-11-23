import { getSession } from '@/server/auth/session';
import { json, unauthorized } from '@/server/http';
import { usageSummary } from '@/server/store';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function clampDays(raw: string | null): number {
  if (raw === null || raw.trim() === '') return 7;
  const value = Number(raw);
  if (!Number.isFinite(value)) return 7;
  return Math.min(30, Math.max(1, Math.trunc(value)));
}

export async function GET(request: Request) {
  const user = await getSession();
  if (!user) return unauthorized();
  const days = clampDays(new URL(request.url).searchParams.get('days'));
  return json(usageSummary({ days }));
}
