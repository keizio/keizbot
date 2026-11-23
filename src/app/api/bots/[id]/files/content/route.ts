import { fileWriteSchema } from '@/lib/api-schema';
import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { getBot } from '@/server/store';
import { readWorkspaceFile, writeWorkspaceFile } from '@/server/tools/fs';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, { params }: Params) {
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getBot(id)) return error('Bot not found', 404);
  const path = new URL(request.url).searchParams.get('path');
  if (!path) return error('path is required', 400);
  try {
    return json(readWorkspaceFile(id, path));
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not read file', 400);
  }
}

export async function PUT(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getBot(id)) return error('Bot not found', 404);
  try {
    const input = fileWriteSchema.parse(await request.json());
    return json(writeWorkspaceFile(id, input.path, input.content));
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not write file', 400);
  }
}
