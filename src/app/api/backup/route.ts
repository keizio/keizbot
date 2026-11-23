import { getSession } from '@/server/auth/session';
import { createBackup, BackupInProgressError } from '@/server/backup';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * No body is read: the destination is fixed to dataDir()/backups and the name
 * is generated server-side. There is deliberately no upload, prune or delete.
 */
export async function POST(request: Request) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  try {
    return json(await createBackup());
  } catch (cause) {
    if (cause instanceof BackupInProgressError) return error(cause.message, 409);
    return error(cause instanceof Error ? cause.message : 'Could not create the backup', 500);
  }
}
