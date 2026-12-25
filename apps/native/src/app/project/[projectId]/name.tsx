import { useLingui } from '@lingui/react/macro'
import { MAX_PROJECT_NAME_CHARS } from '@mood-code/protocol'
import { useLocalSearchParams } from 'expo-router'

import { Txt } from '@/components/text'
import { TextSheet } from '@/components/text-sheet'
import { changeProject } from '@/features/projects/actions'
import { useConnection } from '@/stores/connection'
import { useProject } from '@/stores/threads'

const MAX_LETTERS = 2

// `ownShortName` is missing while the letters come from the name, so saving does not make them its own.
type Params = { projectId: string; field: 'name' | 'shortName'; ownShortName?: string }

export default function ProjectNameSheet() {
  const { t } = useLingui()
  const { projectId, field, ownShortName = '' } = useLocalSearchParams<Params>()
  const connected = useConnection((state) => state.status.kind === 'connected')
  const project = useProject(projectId)
  const isShort = field === 'shortName'

  const save = async (text: string) => {
    const shortName = text === '' ? null : text
    const saved = await changeProject(
      projectId,
      isShort ? { type: 'shortName', shortName } : { type: 'name', name: text }
    )
    return saved !== null
  }

  return (
    <TextSheet
      title={isShort ? t`Short name` : t`Project name`}
      initial={isShort ? ownShortName : (project?.name ?? '')}
      inputLabel={isShort ? t`Short name` : t`Project name`}
      placeholder={isShort ? t`From the name` : t`Project name`}
      maxLength={isShort ? MAX_LETTERS : MAX_PROJECT_NAME_CHARS}
      singleLine
      optional={isShort}
      saveLabel={t`Save`}
      disabled={!connected || !project}
      onSave={save}
    >
      {isShort ? (
        <Txt variant='caption' tone='secondary'>
          {t`One or two letters for its icon. Leave it empty to take them from the name.`}
        </Txt>
      ) : null}
    </TextSheet>
  )
}
