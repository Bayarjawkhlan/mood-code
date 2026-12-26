import { useState } from 'react'

import { View } from 'react-native'

import type { MessageDescriptor } from '@lingui/core'
import { msg } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { ProjectView, ThreadSummary } from '@mood-code/protocol'

import { GroupCard, SectionHeader } from '@/components/grouped'
import { ROW_PARTS, type RowPart, type TitleLines } from '@/connection/row-settings'
import { setSettings } from '@/connection/session'
import { ChoiceRow, Footnote, SwitchRow } from '@/features/settings/rows'
import { SettingsPage } from '@/features/settings/settings-page'
import { ThreadRowBody } from '@/features/threads/thread-row'
import { useConnection } from '@/stores/connection'

const PART_TEXTS: Record<RowPart, { label: MessageDescriptor; description?: MessageDescriptor }> = {
  project: { label: msg`Project` },
  environment: {
    label: msg`Environment`,
    description: msg`The computer it runs on, when there is more than one.`
  },
  age: { label: msg`Age`, description: msg`How long ago something happened in it.` },
  branch: { label: msg`Branch`, description: msg`Only for a thread with its own worktree.` },
  preview: { label: msg`Preview`, description: msg`The start of the last reply.` },
  agent: { label: msg`Agent`, description: msg`The mark of Claude, Codex or another agent.` }
}

const LINES: { value: TitleLines; label: MessageDescriptor }[] = [
  { value: 1, label: msg`One line` },
  { value: 2, label: msg`Two lines` }
]

const PROJECT: ProjectView = {
  id: 'sample',
  name: 'Mood Code',
  shortName: 'MC',
  path: '',
  color: 'indigo',
  hidden: false,
  archived: false,
  pinned: false
}

export default function ThreadRowsScreen() {
  const { t } = useLingui()
  const parts = useConnection((state) => state.settings.rowParts)
  const lines = useConnection((state) => state.settings.titleLines)
  const [now] = useState(() => Date.now())

  const sample: ThreadSummary = {
    id: 'sample',
    projectId: PROJECT.id,
    title: t`Keep the draft when the connection drops while a message is being sent`,
    agent: 'claude',
    status: 'idle',
    turnStartedAt: null,
    lastActivityAt: now - 12 * 60_000,
    unread: true,
    pinned: false,
    snoozedUntil: null,
    settledAt: null,
    pendingApprovals: 0,
    queued: 0,
    subThreadsRunning: 0,
    limit: null,
    preview: t`The draft stays now, and it is sent once the phone is back.`,
    worktree: { branch: 'mood/keep-the-draft', base: 'main', state: 'here' }
  }

  const toggle = (part: RowPart, on: boolean) =>
    setSettings({ rowParts: ROW_PARTS.filter((candidate) => (candidate === part ? on : parts.includes(candidate))) })

  return (
    <SettingsPage
      title={t`Thread rows`}
      pinned={
        <>
          <SectionHeader title={t`Preview`} />
          <GroupCard>
            <View pointerEvents='none' accessibilityElementsHidden importantForAccessibility='no-hide-descendants'>
              <ThreadRowBody thread={sample} project={PROJECT} environment='MacBook Pro' now={now} />
            </View>
          </GroupCard>
        </>
      }
    >
      <SectionHeader title={t`Show in a row`} />
      <GroupCard>
        {ROW_PARTS.map((part, index) => {
          const { label, description } = PART_TEXTS[part]
          return (
            <SwitchRow
              key={part}
              label={t(label)}
              description={description ? t(description) : undefined}
              value={parts.includes(part)}
              separator={index < ROW_PARTS.length - 1}
              onChange={(value) => toggle(part, value)}
            />
          )
        })}
      </GroupCard>

      <SectionHeader title={t`Long titles`} />
      <GroupCard>
        {LINES.map(({ value, label }, index) => (
          <ChoiceRow
            key={value}
            label={t(label)}
            selected={lines === value}
            separator={index < LINES.length - 1}
            onSelect={() => setSettings({ titleLines: value })}
          />
        ))}
      </GroupCard>
      <Footnote>
        {t`For the lists of threads and the Inbox. What needs you, a running turn and a usage limit always show.`}
      </Footnote>
    </SettingsPage>
  )
}
