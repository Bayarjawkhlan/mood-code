import { useState } from 'react'

import { plural } from '@lingui/core/macro'
import { useLingui } from '@lingui/react/macro'
import type { HelperView, ServerSettingsView } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { type Href, router } from 'expo-router'

import { GroupCard, SectionHeader } from '@/components/grouped'
import { MenuValue } from '@/features/jobs/form-parts'
import { accountOf, modelName, useAccountModels } from '@/features/settings/models'
import { NumberRow } from '@/features/settings/number-row'
import { BlockRow, NavRow, SwitchRow } from '@/features/settings/rows'
import {
  HELPERS,
  LISTS,
  NUMBERS,
  PICKS,
  type ServerRow,
  type ServerSection,
  TOGGLES,
  rowId,
  visibleRows
} from '@/features/settings/server-rows'
import { ServerNotice, applyServerSetting, useServerSettingsScreen } from '@/features/settings/server-settings'
import { SettingsPage } from '@/features/settings/settings-page'

type RowProps = { row: ServerRow; settings: ServerSettingsView; separator: boolean }

function HelperRow({
  helper,
  settings,
  separator
}: {
  helper: HelperView
  settings: ServerSettingsView
  separator: boolean
}) {
  const { t } = useLingui()
  const { role, providerId, model } = helper
  const { models } = useAccountModels(providerId !== null && model !== null ? [providerId] : [])
  const { label, usual, usualModel } = HELPERS[role]
  const value =
    providerId === null
      ? t(usual)
      : [
          accountOf(settings, providerId)?.name ?? t`An account that is gone`,
          modelName(models, providerId, model) ?? t(usualModel)
        ].join(' · ')
  return (
    <NavRow
      label={t(label)}
      value={value}
      separator={separator}
      onPress={() => router.push({ pathname: '/settings/helper', params: { role } })}
    />
  )
}

function Row({ row, settings, separator }: RowProps) {
  const { t } = useLingui()
  // The native switch moves by itself, so a change that was turned down needs a fresh one.
  const [refusals, setRefusals] = useState(0)
  const { toggles, agents } = settings

  switch (row.type) {
    case 'toggle': {
      const text = TOGGLES[row.key]
      const { key } = row
      if (!text) return null
      return (
        <SwitchRow
          key={refusals}
          icon={text.icon}
          label={t(text.label)}
          description={t(text.description)}
          value={toggles.some((toggle) => toggle.key === key && toggle.value)}
          separator={separator}
          onChange={(value) =>
            void applyServerSetting({ setting: 'toggle', key, value }).then((done) => {
              if (!done) setRefusals((count) => count + 1)
            })
          }
        />
      )
    }
    case 'number': {
      const text = NUMBERS[row.key]
      const number = agents?.numbers.find(({ key }) => key === row.key)
      if (!text || !number) return null
      return (
        <NumberRow
          number={number}
          label={t(text.label)}
          description={t(text.description)}
          separator={separator}
          onChange={(value) => applyServerSetting({ setting: 'number', key: number.key, value })}
        />
      )
    }
    case 'pick': {
      const text = PICKS[row.key]
      const pick = agents?.picks.find(({ key }) => key === row.key)
      if (!text || !pick) return null
      const options = pick.options.flatMap((id) => {
        const label = text.options[id]
        return label ? [{ id, label: t(label) }] : []
      })
      return (
        <BlockRow label={t(text.label)} description={t(text.description)} separator={separator}>
          <MenuValue
            flush
            label={t(text.label)}
            value={options.find(({ id }) => id === pick.value)?.label ?? pick.value}
            options={options}
            selected={pick.value}
            onChoose={(value) => {
              if (value === pick.value) return
              void Haptics.selectionAsync()
              void applyServerSetting({ setting: 'pick', key: pick.key, value })
            }}
          />
        </BlockRow>
      )
    }
    case 'helper': {
      const helper = agents?.helpers.find(({ role }) => role === row.role)
      return helper ? <HelperRow helper={helper} settings={settings} separator={separator} /> : null
    }
    case 'list': {
      if (!agents) return null
      const isChain = row.list === 'fallback'
      const steps = agents.fallback.steps.map(({ providerId }) => accountOf(settings, providerId)?.name ?? t`Removed`)
      const count = agents.snooze.presets.length
      const href: Href = isChain ? '/settings/fallback-chain' : '/settings/snooze-options'
      return (
        <NavRow
          label={t(LISTS[row.list].label)}
          value={
            isChain
              ? steps.length === 0
                ? t`None: a thread stops at a usage limit`
                : steps.join(' → ')
              : t`${plural(count, { one: '# option', other: '# options' })}`
          }
          separator={separator}
          onPress={() => router.push(href)}
        />
      )
    }
  }
}

export function ServerSettingsPage({ title, sections }: { title: string; sections: readonly ServerSection[] }) {
  const { t } = useLingui()
  const { connected, supported, settings } = useServerSettingsScreen()
  return (
    <SettingsPage title={title}>
      <ServerNotice connected={connected} supported={supported} />
      {settings
        ? sections.map((section) => {
            const rows = visibleRows(section.rows, settings)
            if (rows.length === 0) return null
            const heading = t(section.title)
            return [
              <SectionHeader key={`${heading}-header`} title={heading} />,
              <GroupCard key={heading}>
                {rows.map((row, index) => (
                  <Row key={rowId(row)} row={row} settings={settings} separator={index < rows.length - 1} />
                ))}
              </GroupCard>
            ]
          })
        : null}
    </SettingsPage>
  )
}
