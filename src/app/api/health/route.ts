import { json } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  return json({
    ok: true,
    name: 'keizbot',
    version: '0.1.0',
    time: new Date().toISOString(),
  });
}
