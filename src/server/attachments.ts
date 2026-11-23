import fs from 'node:fs';
import path from 'node:path';
import type { Attachment } from '@/lib/types';
import { workspaceRootForBot } from './db';
import { ensureWorkspace, resolveInside } from './tools/paths';

/** Per-file and per-message caps. A local app still should not swallow a DVD. */
export const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_NAME = 120;

/**
 * Reduce a dropped name to something safe.
 *
 * `path.basename` alone is not enough: it keeps control characters and trailing
 * dots, and on macOS ".." survives. Take the last segment, strip anything that is
 * not a sane filename character, and refuse the result if it is empty, "." or
 * ".." so the caller fails loudly instead of writing somewhere surprising.
 */
export function safeAttachmentName(raw: string): string {
  const lastSegment = raw.split(/[/\\]/).pop() ?? '';
  const cleaned = lastSegment
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[^A-Za-z0-9._ -]/g, '_')
    .replace(/^\.+/, '')
    .trim()
    .slice(0, MAX_ATTACHMENT_NAME);
  if (!cleaned || cleaned === '.' || cleaned === '..') {
    throw new Error('Invalid attachment name');
  }
  return cleaned;
}

export interface UploadResult {
  attachment: Attachment;
}

/** Store one uploaded file under the bot workspace, inside the jail. */
export function saveAttachment(botId: string, fileName: string, data: Uint8Array): Attachment {
  if (data.byteLength > MAX_ATTACHMENT_BYTES) {
    throw new Error(`Attachments are limited to ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)} MB each`);
  }
  const name = safeAttachmentName(fileName);
  const root = ensureWorkspace(botId);
  const relative = path.posix.join('uploads', crypto.randomUUID(), name);
  const target = resolveInside(root, relative);
  if (!target) throw new Error('Attachment path escapes the workspace');
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, data);
  return { name, size: data.byteLength, path: relative };
}

/** Largest multipart body worth parsing: every file at its cap plus form overhead. */
export const MAX_UPLOAD_BYTES = MAX_ATTACHMENT_BYTES * MAX_ATTACHMENTS + 1024 * 1024;

/**
 * Reject an oversized upload before `formData()` buffers it in memory.
 *
 * Missing `Content-Length` (chunked) cannot be checked here; the per-file cap in
 * `saveAttachments` is still the backstop, but the body has been read by then.
 */
export function uploadBodyTooLarge(contentLength: string | null): boolean {
  if (!contentLength) return false;
  const bytes = Number(contentLength);
  return Number.isFinite(bytes) && bytes > MAX_UPLOAD_BYTES;
}

export interface AttachmentFile {
  name: string;
  data: Uint8Array;
}

/**
 * Save a whole message's files, all or nothing.
 *
 * A partial failure (bad name, disk error) used to leave earlier files on disk
 * with no message pointing at them. Validate every file first, then remove what
 * was written if a later one fails.
 */
export function saveAttachments(botId: string, files: AttachmentFile[]): Attachment[] {
  if (!files.length) throw new Error('No file provided');
  if (files.length > MAX_ATTACHMENTS) {
    throw new Error(`At most ${MAX_ATTACHMENTS} files per message`);
  }
  for (const file of files) {
    if (file.data.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new Error(`Attachments are limited to ${Math.round(MAX_ATTACHMENT_BYTES / 1024 / 1024)} MB each`);
    }
  }
  const root = ensureWorkspace(botId);
  const saved: Attachment[] = [];
  try {
    for (const file of files) saved.push(saveAttachment(botId, file.name, file.data));
    return saved;
  } catch (cause) {
    for (const item of saved) {
      const target = resolveInside(root, item.path);
      if (target) fs.rmSync(target, { force: true });
    }
    throw cause;
  }
}

/**
 * Validate a client-supplied attachment reference before a run uses it.
 *
 * The client can only name files it uploaded, so the path must sit under
 * `uploads/` and the file must exist. Size is read from disk, never trusted.
 */
export function verifyAttachmentRef(botId: string, ref: Attachment): Attachment {
  const root = workspaceRootForBot(botId);
  const cleaned = String(ref.path ?? '');
  if (!cleaned.startsWith('uploads/') || cleaned.includes('..')) {
    throw new Error('Attachment must be an uploaded file');
  }
  const target = resolveInside(root, cleaned);
  if (!target || !fs.existsSync(target) || !fs.statSync(target).isFile()) {
    throw new Error(`Attachment not found: ${ref.name ?? cleaned}`);
  }
  return {
    name: safeAttachmentName(ref.name || path.basename(target)),
    size: fs.statSync(target).size,
    path: cleaned,
  };
}

/** The block appended to the user turn so the agent uses the paths it is given. */
export function attachmentPromptBlock(attachments: Attachment[]): string {
  if (!attachments.length) return '';
  const lines = attachments.map(
    (item) => `- ${item.name} (${item.size} bytes) at ${item.path}`,
  );
  return [
    '',
    'Attached files, relative to your workspace. Read them with read_file rather than guessing:',
    ...lines,
  ].join('\n');
}
