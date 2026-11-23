import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { getBot } from '@/server/store';
import { listWorkspaceDir } from '@/server/tools/fs';
import { ensureWorkspace, walkFiles } from '@/server/tools/paths';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getBot(id)) return error('Bot not found', 404);
  const url = new URL(request.url);
  const path = url.searchParams.get('path') || '.';
  try {
    if (url.searchParams.get('tree') === '1') {
      const root = ensureWorkspace(id);
      return json({ tree: walkFiles(root, '.', { maxDepth: 6, maxFiles: 2000 }) });
    }
    return json({ path, entries: listWorkspaceDir(id, path) });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not list files', 400);
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getBot(id)) return error('Bot not found', 404);
  try {
    const body = (await request.json()) as { path?: string; name?: string };
    if (!body.name || /[/\\]/.test(body.name)) return error('Invalid file name', 400);
    const { writeWorkspaceFile } = await import('@/server/tools/fs');
    const target = `${body.path && body.path !== '.' ? `${body.path}/` : ''}${body.name}`;
    writeWorkspaceFile(id, target, '');
    return json({ path: target, entries: listWorkspaceDir(id, body.path || '.') }, 201);
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not create file', 400);
  }
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getBot(id)) return error('Bot not found', 404);
  const target = new URL(request.url).searchParams.get('path');
  if (!target) return error('path is required', 400);
  try {
    const fs = await import('node:fs');
    const { resolveInside } = await import('@/server/tools/paths');
    const root = ensureWorkspace(id);
    fs.rmSync(resolveInside(root, target), { recursive: true, force: true });
    return json({ ok: true });
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not delete', 400);
  }
}
