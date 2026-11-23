import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { resetDb } from './db';
import type { Bot } from '@/lib/types';
import {
  createBot,
  createOrganization,
  ensureOrgDefaults,
  deleteBot,
  getMail,
  listMailbox,
  markMailDelivered,
  markMailRead,
  sendMail,
  unreadMailCount,
} from './store';

let sender: Bot;
let recipient: Bot;
let outsider: Bot;

beforeAll(() => {
  process.env.KEIZBOT_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'keizbot-mail-'));
  resetDb();
  ensureOrgDefaults();
  createOrganization('Mail org');
  const mk = (name: string) =>
    createBot({
      name,
      role: 'test bot',
      avatarSeed: name.toLowerCase(),
      provider: 'local',
      autonomy: 'auto',
    });
  sender = mk('Sender');
  recipient = mk('Recipient');
  outsider = mk('Outsider');
});

describe('agent mail', () => {
  it('starts as sent and counts as unread for the recipient only', () => {
    const mail = sendMail({
      fromBotId: sender.id,
      toBotId: recipient.id,
      subject: 'Handover',
      body: 'Please check the deploy log.',
    });
    expect(mail.status).toBe('sent');
    expect(mail.deliveredAt).toBeNull();
    expect(mail.readAt).toBeNull();
    expect(mail.fromName).toBe('Sender');
    expect(mail.toName).toBe('Recipient');
    expect(unreadMailCount(recipient.id)).toBe(1);
    expect(unreadMailCount(sender.id)).toBe(0);
    expect(unreadMailCount(outsider.id)).toBe(0);
  });

  it('marks delivered when the recipient run starts, never on send', () => {
    const before = unreadMailCount(recipient.id);
    const changed = markMailDelivered(recipient.id);
    expect(changed).toBeGreaterThanOrEqual(before);
    const inbox = listMailbox(recipient.id, 'inbox');
    expect(inbox.every((item) => item.status !== 'sent')).toBe(true);
    expect(inbox[0].deliveredAt).not.toBeNull();
  });

  it('does not mark another bot receipt on a foreign run', () => {
    const mail = sendMail({
      fromBotId: sender.id,
      toBotId: outsider.id,
      subject: 'Separate',
      body: 'Only for the outsider.',
    });
    markMailDelivered(recipient.id);
    expect(getMail(mail.id)?.status).toBe('sent');
  });

  it('marks read only when opened, and is idempotent', () => {
    const mail = sendMail({
      fromBotId: sender.id,
      toBotId: recipient.id,
      subject: 'Read me',
      body: 'Body',
    });
    const first = markMailRead(mail.id);
    expect(first?.status).toBe('read');
    expect(first?.readAt).not.toBeNull();
    const second = markMailRead(mail.id);
    expect(second?.readAt).toBe(first?.readAt);
  });

  it('separates inbox from sent and keeps newest first', () => {
    const email = sendMail({
      fromBotId: sender.id,
      toBotId: recipient.id,
      subject: 'Newest',
      body: 'Newest body',
    });
    expect(listMailbox(recipient.id, 'inbox')[0].id).toBe(email.id);
    expect(listMailbox(sender.id, 'sent')[0].id).toBe(email.id);
    expect(listMailbox(recipient.id, 'sent')).toHaveLength(0);
  });

  it('links a reply to its parent', () => {
    const parent = sendMail({
      fromBotId: sender.id,
      toBotId: recipient.id,
      subject: 'Question',
      body: 'Q',
    });
    const reply = sendMail({
      fromBotId: recipient.id,
      toBotId: sender.id,
      subject: 'Re: Question',
      body: 'A',
      inReplyTo: parent.id,
    });
    expect(reply.inReplyTo).toBe(parent.id);
    expect(listMailbox(sender.id, 'inbox')[0].id).toBe(reply.id);
  });

  it('clears mail when a bot is deleted', () => {
    const mail = sendMail({
      fromBotId: sender.id,
      toBotId: outsider.id,
      subject: 'Doomed',
      body: 'x',
    });
    deleteBot(outsider.id);
    expect(getMail(mail.id)).toBeNull();
  });

  it('ignores unknown mail ids instead of throwing', () => {
    expect(markMailRead('mail_missing')).toBeNull();
  });
});

describe('mail authorization and limits', () => {
  it('refuses to mark another bot\'s mail read through a scoped id', () => {
    const mail = sendMail({
      fromBotId: sender.id,
      toBotId: recipient.id,
      subject: 'Scoped',
      body: 'only recipient may read',
    });
    expect(markMailRead(mail.id, outsider.id)).toBeNull();
    expect(getMail(mail.id)?.status).not.toBe('read');
    expect(markMailRead(mail.id, recipient.id)?.status).toBe('read');
  });

  it('caps the stored body at the store boundary', () => {
    const mail = sendMail({
      fromBotId: sender.id,
      toBotId: recipient.id,
      subject: 'Long',
      body: 'x'.repeat(20_000),
    });
    expect(mail.body.length).toBe(4000);
  });
});
