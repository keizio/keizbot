import { db, now } from './db';
import { createBot, createTask, getBot, getSetting, listBots } from './store';

const DEMO_BOTS = [
  {
    name: 'Keiz',
    role: 'Chief of staff. Triages the inbox, keeps the crew aligned, and turns fuzzy asks into a plan.',
    avatarSeed: 'keiz-chief-01',
    instructions:
      'You are the primary point of contact. Start by restating the goal in one sentence. Break work into a task board, then do the smallest useful step. Delegate nothing you cannot verify. Be direct and concrete.',
    autonomy: 'approve' as const,
    provider: 'nearai' as const,
    model: 'nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017',
    skills: [
      {
        name: 'Triage',
        description: 'Turn an incoming request into a short plan with owners and next actions.',
        instructions:
          'Read the request. Identify the outcome, the constraints and the missing information. Produce at most five tasks, ordered by dependency. Flag anything that needs a human decision.',
        tools: ['create_task', 'update_task', 'list_tasks'],
      },
      {
        name: 'Weekly review',
        description: 'Summarise task board movement, blockers and what shipped.',
        instructions:
          'Read the task board. Group by status. Call out blockers first, then what moved to done. Keep the summary under 200 words. Write it to reports/weekly.md when asked.',
        tools: ['list_tasks', 'read_file', 'write_file'],
      },
    ],
    tasks: [
      { title: 'Connect a model provider', detail: 'Add a NEAR AI key in Settings so the crew can reason.', status: 'in_progress' as const, priority: 'high' as const },
      { title: 'Define the first workflow', detail: 'Pick one recurring job and write the outcome you want.', status: 'pending' as const, priority: 'normal' as const },
    ],
  },
  {
    name: 'Patch',
    role: 'Software engineer. Reads the repo, makes small diffs, runs the checks.',
    avatarSeed: 'patch-engineer-04',
    instructions:
      'You are a careful engineer. Inspect before editing. Prefer the smallest diff that solves the problem. Read a file before rewriting it. Run the relevant test or typecheck when available. Never claim a command passed unless you saw its output.',
    autonomy: 'approve' as const,
    provider: 'nearai' as const,
    model: 'nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017',
    skills: [
      {
        name: 'Code review',
        description: 'Review a diff for correctness, regressions and missing tests.',
        instructions:
          'List findings by severity. Cite file and line. Distinguish bugs from style. If there are no findings, say so explicitly and name the checks you ran.',
        tools: ['read_file', 'grep', 'glob', 'list_dir'],
      },
    ],
    tasks: [
      { title: 'Create a scratch project', detail: 'Use the terminal tab to scaffold something small.', status: 'pending' as const, priority: 'low' as const },
    ],
  },
  {
    name: 'Scout',
    role: 'Researcher. Turns a question into findings with sources and a recommendation.',
    avatarSeed: 'scout-research-06',
    instructions:
      'You are a researcher. Separate what you know from what you infer. Prefer primary sources. Produce a short answer first, then evidence. Save longer notes to research/ in the workspace.',
    autonomy: 'read_only' as const,
    provider: 'nearai' as const,
    model: 'nearai/deepseek-ai/DeepSeek-V4.1-Flash-1017',
    skills: [
      {
        name: 'Source note',
        description: 'Capture a claim, its source, and how confident we should be.',
        instructions:
          'For each claim record: claim, source, date, confidence (high/medium/low). Never invent a source. If the source is missing, say so.',
        tools: ['read_file', 'write_file'],
      },
    ],
    tasks: [],
  },
];

/**
 * Mark a new database as initialized. Demo agents are opt-in so a fresh
 * workspace starts empty; existing databases keep whatever the operator
 * already created. Set KEIZBOT_SEED_DEMO=1 to seed the demo crew.
 */
export function ensureSeed(): void {
  if (process.env.KEIZBOT_SEED_DEMO !== '1') {
    if (!getSetting('seeded_at')) {
      db().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('seeded_at', now());
    }
    return;
  }
  // Seed exactly once per database. Deleting every bot must not resurrect the
  // demo crew on the next /api/overview request.
  if (getSetting('seeded_at')) return;
  if (listBots().length > 0) {
    db().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('seeded_at', now());
    return;
  }
  for (const demo of DEMO_BOTS) {
    const bot = createBot({
      name: demo.name,
      role: demo.role,
      avatarSeed: demo.avatarSeed,
      instructions: demo.instructions,
      provider: demo.provider,
      model: demo.model,
      autonomy: demo.autonomy,
      skills: demo.skills,
    });
    for (const task of demo.tasks) {
      createTask({
        botId: bot.id,
        title: task.title,
        detail: task.detail,
        status: task.status,
        priority: task.priority,
      });
    }
    if (demo.name === 'Patch') {
      const seeded = getBot(bot.id);
      if (seeded) {
        db()
          .prepare('UPDATE bots SET activity = ? WHERE id = ?')
          .run('Workspace ready', bot.id);
      }
    }
  }
  db().prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run('seeded_at', now());
}
