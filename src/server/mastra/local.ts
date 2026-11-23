import type { Bot, ChatEvent } from '@/lib/types';
import { listTasks } from '../store';
import { listWorkspaceDir } from '../tools/fs';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Deterministic offline provider. It is not a model: it answers the two
 * questions that prove the runtime works (files, tasks) and explains how to
 * connect a real OpenAI-compatible endpoint. Tests and demos run without keys.
 */
export async function* localStream(
  bot: Bot,
  message: string,
  reason: string,
): AsyncGenerator<ChatEvent> {
  const lower = message.toLowerCase();

  if (/\b(files?|tree|workspace)\b/.test(lower) && /\b(list|show|what)\b/.test(lower)) {
    const callId = crypto.randomUUID();
    yield {
      type: 'tool',
      phase: 'call',
      call: { id: callId, name: 'list_dir', args: { path: '.' }, status: 'running' },
    };
    await sleep(120);
    const entries = listWorkspaceDir(bot.id, '.');
    yield {
      type: 'tool',
      phase: 'result',
      call: {
        id: callId,
        name: 'list_dir',
        args: { path: '.' },
        result: { ok: true, path: '.', entries },
        status: 'done',
      },
    };
    const text =
      entries.length > 0
        ? `Your workspace contains:\n\n${entries
            .map((entry) => `- \`${entry.name}${entry.type === 'dir' ? '/' : ''}\``)
            .join('\n')}\n\n_Offline provider: connect NEAR AI or another OpenAI-compatible model in Settings to let me read and edit these files._`
        : 'The workspace is empty. Create a file in the Files tab, or connect a model so I can do it.';
    for (const chunk of text.match(/.{1,24}/gs) ?? [text]) {
      yield { type: 'text', delta: chunk };
      await sleep(12);
    }
    return;
  }

  if (/\btasks?\b/.test(lower)) {
    const tasks = listTasks(bot.id);
    const text = tasks.length
      ? `Here is your task board:\n\n${tasks
          .map((task) => `- **${task.title}** — ${task.status.replace('_', ' ')}`)
          .join('\n')}`
      : 'The task board is empty.';
    for (const chunk of text.match(/.{1,24}/gs) ?? [text]) {
      yield { type: 'text', delta: chunk };
      await sleep(12);
    }
    return;
  }

  const text = `I'm **${bot.name}**, running on keizbot's offline provider.

${reason}

**To bring me online**, open Settings and add a NEAR AI key, an OpenAI key, or point a bot at any OpenAI-compatible base URL. NEAR AI is the default: \`https://cloud-api.near.ai/v1\` with model \`nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017\`.

Once connected I can:
- read, write and edit files in my workspace
- run commands (with your approval)
- keep a per-bot task board and report live state
- use the skills installed in the bot wizard

Try \`list files\` or \`show tasks\` — those two work without a key.`;

  for (const chunk of text.match(/.{1,24}/gs) ?? [text]) {
    yield { type: 'text', delta: chunk };
    await sleep(10);
  }
}
