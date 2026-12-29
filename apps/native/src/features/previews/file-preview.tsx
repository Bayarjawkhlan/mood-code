import { useCallback, useState } from 'react'

import { Alert, View } from 'react-native'

import { useLingui } from '@lingui/react/macro'
import type { PreviewKind } from '@mood-code/viewers/kinds'
import { File } from 'expo-file-system'

import { StateView } from '@/components/state-view'
import { errorMessage } from '@/connection/session'
import { DocumentViewer } from '@/features/previews/document-viewer'
import { MAX_BYTES, MAX_MODEL_BYTES, useFileCopy } from '@/features/previews/file-copy'
import { ImageViewer } from '@/features/previews/image-viewer'
import { MediaViewer } from '@/features/previews/media-viewer'
import { PageViewer, PdfViewer } from '@/features/previews/page-viewer'
import { SharedViewer } from '@/features/previews/shared-viewer'
import { formatSize } from '@/lib/size'
import { useTheme } from '@/theme/use-theme'

type Props = { projectId: string; path: string; kind: PreviewKind; isOnline: boolean }

const limitOf = (kind: PreviewKind) => {
  if (kind === 'video' || kind === 'audio') return null
  return kind === 'model' ? MAX_MODEL_BYTES : MAX_BYTES
}

export function FilePreview(props: Props) {
  const { projectId, path, kind } = props
  // A database stays on its computer: only the rows on the screen are sent.
  if (kind === 'database') return <SharedViewer projectId={projectId} path={path} kind={kind} file={null} />
  return <CopiedPreview {...props} />
}

function CopiedPreview({ projectId, path, kind, isOnline }: Props) {
  const theme = useTheme()
  const { t, i18n } = useLingui()
  const { state, start, cancel } = useFileCopy(projectId, path, limitOf(kind))

  switch (state.status) {
    case 'checking':
      return <StateView loading message={t`Opening…`} />
    case 'failed':
      return (
        <StateView
          title={t`Could not open the file`}
          message={state.message}
          action={{ label: t`Try again`, onPress: () => start(true) }}
        />
      )
    case 'tooLarge': {
      const size = formatSize(state.size, i18n.locale)
      return <StateView title={t`Too large to show`} message={t`This file is ${size}. Open it on the computer.`} />
    }
    case 'asks': {
      const size = formatSize(state.size, i18n.locale)
      return <StateView message={size} action={{ label: t`Load`, onPress: () => start(true) }} />
    }
    case 'loading': {
      const loaded = formatSize(state.loaded, i18n.locale)
      const size = formatSize(state.size, i18n.locale)
      const share = state.size === 0 ? 0 : state.loaded / state.size
      return (
        <StateView message={t`${loaded} of ${size}`} action={{ label: t`Cancel`, onPress: () => cancel(state.size) }}>
          <View
            accessible
            accessibilityRole='progressbar'
            accessibilityValue={{ min: 0, max: 100, now: Math.round(share * 100) }}
            style={{ width: 200, height: 4, borderRadius: 2, overflow: 'hidden', backgroundColor: theme.rule }}
          >
            <View style={{ width: `${share * 100}%`, height: 4, backgroundColor: theme.tint }} />
          </View>
        </StateView>
      )
    }
    case 'ready':
      return <ReadyPreview projectId={projectId} path={path} kind={kind} isOnline={isOnline} file={state.file} />
  }
}

function ReadyPreview({ projectId, path, kind, isOnline, file }: Props & { file: File }) {
  const { t } = useLingui()
  const [hasFailed, setFailed] = useState(false)
  const handleFail = useCallback(() => setFailed(true), [])

  const name = path.split('/').pop() ?? path
  const openElsewhere = () => {
    File.preview(file).catch((error: unknown) => Alert.alert(t`Could not open the file`, errorMessage(error)))
  }

  // Android's web view draws no PDF.
  const isElsewhere = kind === 'pdf' && process.env.EXPO_OS === 'android'
  if (hasFailed || isElsewhere)
    return (
      <StateView
        title={name}
        message={hasFailed ? t`This file cannot be shown here.` : undefined}
        action={{ label: t`Open in another app`, onPress: openElsewhere }}
      />
    )
  switch (kind) {
    case 'image':
      return <ImageViewer uri={file.uri} name={name} size={file.size} onFail={handleFail} />
    case 'video':
    case 'audio':
      return <MediaViewer uri={file.uri} name={name} isAudio={kind === 'audio'} onFail={handleFail} />
    case 'pdf':
      return <PdfViewer file={file} />
    case 'html':
      return <PageViewer projectId={projectId} path={path} file={file} isOnline={isOnline} />
    case 'markdown':
      return <DocumentViewer projectId={projectId} path={path} file={file} />
    default:
      return <SharedViewer projectId={projectId} path={path} kind={kind} file={file} />
  }
}
