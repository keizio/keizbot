'use client';

import { AppShell } from '@/components/app-shell';
import { SkillLibrary } from '@/components/skills/skill-library';
import { SKILLS } from '@/lib/skills/catalog';

export default function SkillsPage() {
  return (
    <AppShell
      title="Skills"
      subtitle={`${SKILLS.length} curated agent skills · search, filter and inspect`}
      flush
    >
      <div className="h-full min-h-0">
        <SkillLibrary mode="browse" />
      </div>
    </AppShell>
  );
}
