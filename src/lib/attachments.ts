import type { Attachment } from './types';

/**
 * Split the machine block out of a user turn for display.
 *
 * A queued message stores one string: the operator's text followed by an
 * "Attached files" block that gives the agent workspace paths. That is right for
 * the model and wrong for the UI, which should show the typed text and file
 * chips. This parser is display-only; the stored string is never changed.
 *
 * The match is strict and anchored to the last block in the message. If any line
 * does not look like a generated file line, the whole string is returned
 * untouched, so malformed or hand-written text is never silently truncated.
 */

/** Stable opening of the generated block. Wording after the colon may change. */
const BLOCK_PREFIX = 'Attached files, relative to your workspace.';

/** `- name (12 bytes) at uploads/<uuid>/name` */
const FILE_LINE = /^- (.+) \((\d+) bytes\) at (uploads\/.+)$/;

export interface DisplayMessage {
  /** Operator text with the attachment block removed. */
  text: string;
  /** Files recovered from the block, oldest first. Empty when there is no block. */
  files: Attachment[];
}

export function splitAttachmentBlock(content: string): DisplayMessage {
  const marker = `\n\n${BLOCK_PREFIX}`;
  const at = content.lastIndexOf(marker);
  if (at < 0) return { text: content, files: [] };

  const lines = content.slice(at + 2).split('\n');
  const intro = lines[0] ?? '';
  if (!intro.startsWith(BLOCK_PREFIX) || !intro.trimEnd().endsWith(':')) {
    return { text: content, files: [] };
  }

  const fileLines = lines.slice(1).filter((line) => line.length > 0);
  if (fileLines.length === 0) return { text: content, files: [] };

  const files: Attachment[] = [];
  for (const line of fileLines) {
    const match = FILE_LINE.exec(line);
    if (!match) return { text: content, files: [] };
    const [, name, size, path] = match;
    if (path.split('/').includes('..')) return { text: content, files: [] };
    files.push({ name, size: Number(size), path });
  }

  return { text: content.slice(0, at).trim(), files };
}
