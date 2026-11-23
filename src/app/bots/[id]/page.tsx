'use client';

import { useParams } from 'next/navigation';
import { useState } from 'react';
import Link from 'next/link';
import { AlertTriangle, PanelLeftClose, PanelRight, Settings2, Users, X } from 'lucide-react';
import { AppShell } from '@/components/app-shell';
import { ChatPanel } from '@/components/chat/chat-panel';
import { Modal } from '@/components/ui/modal';
import { RightRail } from '@/components/right-rail';
import { StatusPill } from '@/components/status-pill';
import { useBotWorkspace } from '@/lib/client/use-bot';
import { compactHistory } from '@/server/mastra/context';
import type { Bot } from '@/lib/types';

export default function BotPage() {
  const params = useParams<{ id: string }>();
  const botId = params.id;
  const ws = useBotWorkspace(botId);
  const [railOpen, setRailOpen] = useState(false);
  const [railVisible, setRailVisible] = useState(true);

  const onBotChange = (_bot: Bot) => {
    void ws.refresh();
  };

  if (ws.loading) {
    return (
      <AppShell back="/" title="Loading bot…" flush>
        <div className="flex h-full items-center justify-center">
          <div className="flex items-center gap-2 text-[12px] text-dim">
            <span className="size-1.5 animate-pulse rounded-full bg-accent" />
            Opening workspace…
          </div>
        </div>
      </AppShell>
    );
  }

  if (!ws.bot) {
    return (
      <AppShell back="/" title="Bot not found">
        <div className="panel flex flex-col items-start gap-3 p-8">
          <AlertTriangle size={20} className="text-warn" />
          <p className="text-[13.5px] text-fog">This bot no longer exists.</p>
          <Link href="/" className="btn btn-ghost h-8">
            Back to the crew
          </Link>
        </div>
      </AppShell>
    );
  }

  const bot = ws.bot;
  // Same budget the run manager uses, so the meter cannot claim a window the
  // model will not actually receive.
  const context = compactHistory(ws.messages, bot);
  const contextTokens = context.usedTokens;
  const contextWindow = context.windowTokens;
  const contextBudget = context.budgetTokens;
  const compactedMessages = context.droppedMessages;

  return (
    <AppShell
      back="/"
      flush
      title={bot.name}
      subtitle={bot.role}
      actions={
        <>
          <StatusPill status={ws.status} />
          {bot.teamId && (
            <Link href={`/teams/${bot.teamId}`} className="btn btn-ghost h-7 px-2" title="Open team">
              <Users size={13} />
            </Link>
          )}
          <Link
            href={`/bots/new?edit=${bot.id}`}
            className="btn btn-ghost h-7 px-2"
            title="Edit agent"
          >
            <Settings2 size={13} />
          </Link>
          <button
            type="button"
            onClick={() => setRailVisible((value) => !value)}
            className="btn btn-ghost hidden h-7 px-2 xl:inline-flex"
            title={railVisible ? 'Hide side panel' : 'Show side panel'}
          >
            {railVisible ? <PanelLeftClose size={13} /> : <PanelRight size={13} />}
          </button>
          <button
            type="button"
            onClick={() => setRailOpen(true)}
            className="btn btn-ghost h-7 px-2 xl:hidden"
            title="Open side panel"
          >
            <PanelRight size={13} />
          </button>
        </>
      }
    >
      <div className="flex h-full min-h-0">
        <div className="relative flex min-w-0 flex-1 flex-col">
          {ws.error && (
            <div className="flex items-start gap-2 border-b border-danger/20 bg-danger/[0.06] px-4 py-2 text-[11.5px] text-danger">
              <AlertTriangle size={12} className="mt-0.5 shrink-0" />
              <span className="flex-1">{ws.error}</span>
              <button
                type="button"
                onClick={() => ws.setError('')}
                className="text-danger/70 hover:text-danger"
              >
                <X size={12} />
              </button>
            </div>
          )}

          <ChatPanel
            bot={bot}
            messages={ws.messages}
            approvals={ws.approvals}
            queue={ws.queue}
            queuePaused={ws.queuePaused}
            streaming={ws.streaming}
            status={ws.status}
            activity={ws.activity}
            providerLabel={ws.providerLabel}
            onSend={ws.send}
            onStop={ws.stop}
            onResolve={ws.resolveApproval}
            onRemoveQueued={ws.removeQueued}
            onClearQueue={ws.clearQueued}
            onClearChat={ws.clearChat}
            onBotChange={onBotChange}
          />
        </div>

        {railVisible && (
          <aside className="hidden w-[328px] shrink-0 border-l border-line-soft bg-ink-900 xl:block">
            <RightRail
              bot={bot}
              tasks={ws.tasks}
              runs={ws.runs}
              approvals={ws.approvals}
              queue={ws.queue}
              queuePaused={ws.queuePaused}
              contextTokens={contextTokens}
              contextWindow={contextWindow}

              contextBudget={contextBudget}
              compactedMessages={compactedMessages}
              workspace={ws.workspace}
              onAddTask={ws.addTask}
              onTaskStatus={ws.setTaskStatus}
              onBotChange={onBotChange}
              onToggleQueuePause={ws.toggleQueuePause}
              onReorderQueue={ws.reorderQueue}
              onRemoveQueued={ws.removeQueued}
              onClearQueue={ws.clearQueued}
              onClose={() => setRailVisible(false)}
            />
          </aside>
        )}
      </div>

      <Modal
        open={railOpen}
        onClose={() => setRailOpen(false)}
        title="Workspace"
        variant="sheet"
        sheetWidth={380}
        padded={false}
      >
        <RightRail
          bot={bot}
          tasks={ws.tasks}
          runs={ws.runs}
          approvals={ws.approvals}
          queue={ws.queue}
          queuePaused={ws.queuePaused}
          contextTokens={contextTokens}
          contextWindow={contextWindow}

          contextBudget={contextBudget}
          compactedMessages={compactedMessages}
          workspace={ws.workspace}
          onAddTask={ws.addTask}
          onTaskStatus={ws.setTaskStatus}
          onBotChange={onBotChange}
          onToggleQueuePause={ws.toggleQueuePause}
          onReorderQueue={ws.reorderQueue}
          onRemoveQueued={ws.removeQueued}
          onClearQueue={ws.clearQueued}
        />
      </Modal>
    </AppShell>
  );
}
