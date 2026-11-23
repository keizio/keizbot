import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { dataDir } from './db';

function baseSecret(): string {
  if (process.env.KEIZBOT_SESSION_SECRET) return process.env.KEIZBOT_SESSION_SECRET;
  const file = path.join(dataDir(), 'secret');
  if (fs.existsSync(file)) return fs.readFileSync(file, 'utf8').trim();
  const generated = randomBytes(32).toString('hex');
  fs.mkdirSync(dataDir(), { recursive: true });
  fs.writeFileSync(file, generated, { mode: 0o600 });
  return generated;
}

function key(): Buffer {
  return createHash('sha256').update(`keizbot:settings:${baseSecret()}`).digest();
}

/** Shared by the session HMAC so a packaged app never falls back to a literal. */
export function sessionSecret(): string {
  return baseSecret();
}

/** AES-256-GCM at rest. Provider keys are never returned to the browser. */
export function encryptSecret(plain: string): string {
  if (!plain) return '';
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const ciphertext = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `v1:${iv.toString('base64')}:${cipher.getAuthTag().toString('base64')}:${ciphertext.toString('base64')}`;
}

export function decryptSecret(value: string): string {
  if (!value) return '';
  const [version, iv, tag, ciphertext] = value.split(':');
  if (version !== 'v1' || !iv || !tag || !ciphertext) return '';
  try {
    const decipher = createDecipheriv('aes-256-gcm', key(), Buffer.from(iv, 'base64'));
    decipher.setAuthTag(Buffer.from(tag, 'base64'));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, 'base64')),
      decipher.final(),
    ]).toString('utf8');
  } catch {
    return '';
  }
}
