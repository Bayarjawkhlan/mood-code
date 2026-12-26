import { useState } from 'react'

import { ScrollView, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { AutomationTemplateView } from '@mood-code/protocol'
import { router } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { GlassCircle } from '@/components/glass'
import { GroupCard } from '@/components/grouped'
import { Icon } from '@/components/icon'
import { SheetHeader } from '@/components/sheet-header'
import { StateView } from '@/components/state-view'
import { Txt } from '@/components/text'
import { CommandBox } from '@/features/automations/summary'
import { useChoices } from '@/features/automations/use-choices'
import { Fact, Row } from '@/features/bots/parts'
import { ProjectChoice } from '@/features/jobs/form-fields'
import { Setting } from '@/features/jobs/form-parts'
import { CancelHeader, Label } from '@/features/jobs/sheet'
import { useConnection } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

function grouped(templates: readonly AutomationTemplateView[]) {
  const groups = new Map<string, { label: string; templates: AutomationTemplateView[] }>()
  for (const template of templates) {
    const group = groups.get(template.group) ?? { label: template.groupLabel, templates: [] }
    group.templates.push(template)
    groups.set(template.group, group)
  }
  return [...groups.entries()]
}

function Preview({ template, onBack }: { template: AutomationTemplateView; onBack: () => void }) {
  const { t } = useLingui()
  const [projectId, setProjectId] = useState<string | null>(null)
  const use = () =>
    router.replace({
      pathname: '/automation-editor',
      params: { templateId: template.id, ...(projectId !== null && { projectId }) }
    })
  return (
    <>
      <SheetHeader
        title={t`Template`}
        left={<GlassCircle icon='chevronLeft' label={t`All templates`} onPress={onBack} />}
      />
      <View style={{ paddingHorizontal: 20, gap: 16 }}>
        <Txt variant='stateTitle' weight='semibold' showsHidden accessibilityRole='header'>
          {template.name}
        </Txt>
        <Txt showsHidden>{template.description}</Txt>
        <Fact label={t`When`}>{template.when}</Fact>
        <Fact label={t`Works in`}>{template.worksIn}</Fact>
        {template.plugin === null ? null : <Fact label={t`From the plugin`}>{template.plugin}</Fact>}
        {template.check === null ? null : <CommandBox command={template.check} />}
      </View>
      {template.needsProject ? (
        <View style={{ paddingTop: 18 }}>
          <GroupCard>
            <Setting
              label={t`Project`}
              trailing={<ProjectChoice localOnly projectId={projectId} onChoose={setProjectId} />}
            />
          </GroupCard>
        </View>
      ) : null}
      <View style={{ paddingHorizontal: 20, paddingTop: 10 }}>
        <Button
          label={t`Use this template`}
          kind='primary'
          grow
          disabled={template.needsProject && projectId === null}
          onPress={use}
        />
        <Txt variant='caption' tone='secondary' style={{ paddingTop: 10, textAlign: 'center' }}>
          {t`Nothing is created yet. You can change all of it first.`}
        </Txt>
      </View>
    </>
  )
}

export default function AutomationTemplatesSheet() {
  const theme = useTheme()
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const { templates } = useChoices(connected)
  const [picked, setPicked] = useState<AutomationTemplateView | null>(null)
  if (picked)
    return (
      <ScrollView key='preview' contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
        <Preview template={picked} onBack={() => setPicked(null)} />
      </ScrollView>
    )
  if (templates.length === 0)
    return (
      <View style={{ flex: 1 }}>
        <CancelHeader title={t`Templates`} />
        <StateView loading message={t`Loading the templates…`} />
      </View>
    )
  return (
    <ScrollView key='list' contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      <CancelHeader title={t`Templates`} />
      {grouped(templates).map(([id, group]) => (
        <View key={id}>
          <Label>{group.label}</Label>
          {group.templates.map((template) => (
            <Row
              key={template.id}
              title={template.name}
              detail={template.description}
              note={template.when}
              trailing={<Icon name='chevronRight' size={13} color={theme.chevron} weight='semibold' />}
              onPress={() => setPicked(template)}
            />
          ))}
        </View>
      ))}
    </ScrollView>
  )
}
