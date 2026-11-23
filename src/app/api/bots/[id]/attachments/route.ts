import { getSession } from '@/server/auth/session';
import { error, forbiddenOrigin, json, unauthorized } from '@/server/http';
import { getBot } from '@/server/store';
import {
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS,
  saveAttachments,
  uploadBodyTooLarge,
} from '@/server/attachments';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { params: Promise<{ id: string }> };

/**
 * Upload one file for the next message. Multipart, not base64 JSON: a 10 MB file
 * would otherwise be 13 MB of string and has to be parsed twice.
 */
export async function POST(request: Request, { params }: Params) {
  const originError = forbiddenOrigin(request);
  if (originError) return originError;
  const user = await getSession();
  if (!user) return unauthorized();
  const { id } = await params;
  if (!getBot(id)) return error('Bot not found', 404);

  if (uploadBodyTooLarge(request.headers.get('content-length'))) {
    return error(
      `Uploads are limited to ${MAX_ATTACHMENTS} files of ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)} MB each`,
      413,
    );
  }

  try {
    const form = await request.formData();
    const files = form.getAll('files').filter((item): item is File => item instanceof File);
    if (files.length === 0) return error('No file provided', 400);
    if (files.length > MAX_ATTACHMENTS) {
      return error(`At most ${MAX_ATTACHMENTS} files per message`, 400);
    }
    const saved = saveAttachments(
      id,
      await Promise.all(
        files.map(async (file) => ({
          name: file.name,
          data: new Uint8Array(await file.arrayBuffer()),
        })),
      ),
    );
    return json({ attachments: saved }, 201);
  } catch (cause) {
    return error(cause instanceof Error ? cause.message : 'Could not store the file', 400);
  }
}
