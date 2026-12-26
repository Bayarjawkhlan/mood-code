import { useState } from 'react'

import { ScrollView, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_PROJECTS, type SessionPlace, type SessionSource } from '@mood-code/protocol'
import * as Haptics from 'expo-haptics'
import { useLocalSearchParams } from 'expo-router'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Button } from '@/components/button'
import { GroupCard } from '@/components/grouped'
import { Txt } from '@/components/text'
import { SLOW_TIMEOUT_MS } from '@/connection/once'
import { request } from '@/connection/session'
import { refreshThreads } from '@/connection/sync'
import { ProjectChoice } from '@/features/jobs/form-fields'
import { Setting, SwitchValue } from '@/features/jobs/form-parts'
import { CancelHeader, Choice, Label } from '@/features/jobs/sheet'
import { tellFailure } from '@/features/looks/tell-failure'
import { addFolder } from '@/features/projects/actions'
import { confirmIdentity } from '@/features/security/confirm-identity'
import { holdAct } from '@/lib/held-act'
import { openThread } from '@/lib/open-thread'
import { useBusy } from '@/lib/use-busy'
import { useCapability, useConnection } from '@/stores/connection'
import { useProject } from '@/stores/threads'

type Params = {
  source: SessionSource
  id: string
  title: string
  folder?: string
  folderExists?: '1'
  projectId?: string
  canResume?: '1'
}

type Where = 'folder' | 'addFolder' | 'project' | 'noProject'

const HOME = '~/'

export default function ImportSessionSheet() {
  const { t } = useLingui()
  const insets = useSafeAreaInsets()
  const { source, id, title, folder, folderExists, projectId, canResume } = useLocalSearchParams<Params>()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const canAdd = useCapability(CAPABILITY_PROJECTS)
  const ownProject = useProject(projectId)
  // Only a folder below home can be added from here.
  const addable = !ownProject && canAdd && folderExists && folder?.startsWith(HOME) ? folder.slice(HOME.length) : null
  const [where, setWhere] = useState<Where>(ownProject ? 'folder' : 'noProject')
  const [picked, setPicked] = useState<string | null>(null)
  const [resume, setResume] = useState(canResume !== undefined)
  const [busy, run] = useBusy()

  const importIt = async () => {
    if (where === 'addFolder') {
      if (addable === null || !(await confirmIdentity(t`Add a project`))) return
      const isSame = holdAct()
      if (!(await addFolder(addable, null)) || !isSame()) return
    }
    const place: SessionPlace =
      where === 'project' && picked !== null
        ? { type: 'project', projectId: picked }
        : { type: where === 'noProject' ? 'noProject' : 'folder' }
    try {
      const { threadId } = await request({ type: 'importSession', source, id, place, resume }, SLOW_TIMEOUT_MS)
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
      await refreshThreads().catch(() => undefined)
      openThread(threadId)
    } catch (error) {
      await tellFailure(t`Could not import the session`, error, refreshThreads)
    }
  }

  const ownName = ownProject?.name ?? ''
  return (
    <ScrollView contentContainerStyle={{ paddingBottom: insets.bottom + 24 }}>
      <CancelHeader title={t`Import`} />
      <Txt variant='stateTitle' weight='semibold' numberOfLines={3} style={{ paddingHorizontal: 23 }}>
        {title}
      </Txt>
      <Label>{t`Where the thread belongs`}</Label>
      <GroupCard>
        {ownProject ? (
          <Choice
            title={t`${ownName}, where it ran`}
            detail={folder}
            selected={where === 'folder'}
            separator
            onPress={() => setWhere('folder')}
          />
        ) : null}
        {addable === null ? null : (
          <Choice
            title={t`Its folder, as a new project`}
            detail={folder}
            selected={where === 'addFolder'}
            separator
            onPress={() => setWhere('addFolder')}
          />
        )}
        <Choice
          title={ownProject || addable !== null ? t`Another project` : t`A project`}
          selected={where === 'project'}
          separator
          onPress={() => setWhere('project')}
        />
        {where === 'project' ? (
          <Setting
            label={t`Project`}
            separator
            trailing={<ProjectChoice localOnly projectId={picked} onChoose={setPicked} />}
          />
        ) : null}
        <Choice title={t`No project`} selected={where === 'noProject'} onPress={() => setWhere('noProject')} />
      </GroupCard>
      {canResume ? (
        <GroupCard style={{ marginTop: 20 }}>
          <Setting
            label={t`Continue it`}
            hint={
              resume
                ? t`Your next message goes on in the same session.`
                : t`Your next message starts a new session, which gets this one to read.`
            }
            wrap={false}
            trailing={<SwitchValue label={t`Continue it`} value={resume} onValueChange={setResume} />}
          />
        </GroupCard>
      ) : (
        <Txt variant='caption' tone='secondary' style={{ paddingHorizontal: 23, paddingTop: 14 }}>
          {t`This session cannot be continued itself. Your next message starts a new one, which gets this one to read.`}
        </Txt>
      )}
      <View style={{ paddingHorizontal: 20, paddingTop: 24 }}>
        <Button
          label={busy ? t`Importing…` : t`Import`}
          kind='primary'
          fill
          disabled={busy || !connected || (where === 'project' && picked === null)}
          onPress={() => run(importIt)}
        />
      </View>
    </ScrollView>
  )
}
