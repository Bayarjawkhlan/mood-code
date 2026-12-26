import { useLingui } from '@lingui/react/macro'
import { useLocalSearchParams } from 'expo-router'

import { Txt } from '@/components/text'
import { TextSheet } from '@/components/text-sheet'
import { actOnPullRequest } from '@/features/pull-requests/actions'
import { useConnection } from '@/stores/connection'

export default function PullRequestReplySheet() {
  const { t } = useLingui()
  const params = useLocalSearchParams<{ repo: string; number: string; kind: string }>()
  const connected = useConnection((state) => state.status.kind === 'connected')

  const repo = params.repo ?? ''
  const number = Number(params.number)
  const isChanges = params.kind === 'requestChanges'
  const title = isChanges ? t`Request changes` : t`Comment`

  return (
    <TextSheet
      title={title}
      initial=''
      inputLabel={title}
      placeholder={isChanges ? t`What should change?` : t`Leave a comment`}
      saveLabel={title}
      disabled={!connected}
      onSave={(body) =>
        actOnPullRequest(repo, number, isChanges ? { type: 'requestChanges', body } : { type: 'comment', body })
      }
    >
      <Txt variant='meta' tone='secondary'>
        {`${repo} #${number}`}
      </Txt>
    </TextSheet>
  )
}
