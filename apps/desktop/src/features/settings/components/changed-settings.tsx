import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { useTranslate } from '@/lib/i18n'
import { changedFields, changedGroups } from '../changed'
import { useSettings } from '../store'
import type { SettingsField, SettingsRowDef, SettingsSection } from '../types'
import { matchesQuery } from '../utils'
import { ChangedMark } from './changed-mark'
import { ResetAllDialog } from './reset-all-dialog'
import { SettingsCard, SettingsRowFrame } from './settings-card'
import { SettingsHeader } from './settings-header'

type ChangedSettingsProps = { query: string; onSelect: (section: SettingsSection) => void }

export const ChangedSettings = ({ query, onSelect }: ChangedSettingsProps) => {
  const { t } = useLingui()
  const translate = useTranslate()
  const settings = useSettings()

  const [kept, setKept] = useState<ReadonlyArray<SettingsField>>(() => changedFields(settings))
  const [isResetting, setIsResetting] = useState(false)

  const hasChanges = changedFields(settings).length > 0
  const groups = changedGroups(settings, kept)
    .map((group) => ({ ...group, rows: group.rows.filter((row) => matchesQuery(row, query)) }))
    .filter((group) => group.rows.length > 0)
  return (
    <>
      <SettingsHeader
        title={t`Changed`}
        description={<Trans>Every setting that differs from its default.</Trans>}
        action={
          <Button variant='ghost' size='sm' disabled={!hasChanges} onClick={() => setIsResetting(true)}>
            <Trans>Reset all…</Trans>
          </Button>
        }
      />
      {groups.length === 0 ? (
        <Empty className='py-16'>
          <EmptyHeader>
            <EmptyTitle className='text-[13px]'>
              {hasChanges ? <Trans>No changed setting matches</Trans> : <Trans>Everything is at its default</Trans>}
            </EmptyTitle>
            <EmptyDescription className='text-xs'>
              {hasChanges ? (
                <Trans>Try a shorter or different word.</Trans>
              ) : (
                <Trans>A setting you change shows up here.</Trans>
              )}
            </EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        groups.map(({ section, rows }) => (
          <section key={section?.id ?? 'other'} className='flex flex-col gap-3'>
            {section ? (
              <button
                type='button'
                onClick={() => onSelect(section.id)}
                className='self-start rounded-sm text-[15px] font-semibold text-foreground focus-ring hover:underline'
              >
                {translate(section.label)}
              </button>
            ) : (
              <h2 className='text-[15px] font-semibold text-foreground'>
                <Trans>On other pages</Trans>
              </h2>
            )}
            {section ? (
              <SettingsCard rows={rows} showAll />
            ) : (
              <div className='flex flex-col'>
                {rows.map((row) => (
                  <OtherRow key={row.field} row={row} />
                ))}
              </div>
            )}
          </section>
        ))
      )}
      <ResetAllDialog open={isResetting} onOpenChange={setIsResetting} onReset={() => setKept([])} />
    </>
  )
}

const OtherRow = ({ row }: { row: SettingsRowDef }) => {
  const translate = useTranslate()

  return (
    <SettingsRowFrame
      id={`setting-${row.field}`}
      title={translate(row.title)}
      description={translate(row.description)}
      mark={<ChangedMark row={row} />}
    >
      {null}
    </SettingsRowFrame>
  )
}
