import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { useDocumentText } from '@/features/editor/document-text'
import { useEditor } from '@/features/editor/store'
import { baseName, parentFolder } from '@/features/files/paths'
import { projectRootOf } from '@/features/workspace/project-root'
import { ipc } from '@/lib/ipc'
import { GlobeIcon, GlobeOffIcon } from 'lucide-react'
import { HTML_SANDBOX } from '../constants'
import { allowPageNetwork, usePageNetwork } from '../network'
import { openInDefaultApp, pageSrc } from '../utils'

type HtmlViewProps = { groupId: string; path: string; version: number }

export const HtmlView = ({ groupId, path, version }: HtmlViewProps) => {
  const { t } = useLingui()
  const { text } = useDocumentText(groupId, path)
  const isDirty = useEditor((state) => state.dirty[path] === true)
  const token = usePageNetwork((state) => state.tokens[path])
  const [draft, setDraft] = useState(0)

  const unsaved = isDirty ? text : null
  useEffect(() => {
    if (unsaved === null) return
    let isCurrent = true
    ipc.previewDraft(path, unsaved).then(
      () => {
        if (isCurrent) setDraft((count) => count + 1)
      },
      (error: unknown) => console.error('Could not show the unsaved text', error)
    )
    return () => {
      isCurrent = false
    }
  }, [path, unsaved])

  useEffect(
    () => () => {
      ipc.previewDraft(path, null).catch((error: unknown) => console.error('Could not drop the unsaved text', error))
    },
    [path]
  )

  const handleAllow = () => {
    allowPageNetwork(path).catch((error: unknown) => {
      const reason = error instanceof Error ? error.message : String(error)
      toast.error(t`Could not allow web content: ${reason}`)
    })
  }

  const src = pageSrc(path, version, { draft: unsaved === null ? 0 : draft, token })
  return (
    <div className='flex size-full flex-col'>
      <div className='flex h-7 shrink-0 items-center gap-2 border-b border-line px-3 text-[11.5px] text-muted-foreground'>
        {token === undefined ? <GlobeOffIcon className='size-3.5' /> : <GlobeIcon className='size-3.5' />}
        <span className='min-w-0 flex-1 truncate'>
          {token === undefined ? (
            <Trans>Web content is blocked</Trans>
          ) : (
            <Trans>Web content is allowed until the app closes</Trans>
          )}
        </span>
        {token === undefined ? (
          <Button size='xs' variant='ghost' onClick={handleAllow}>
            <Trans>Allow</Trans>
          </Button>
        ) : null}
        <Button
          size='xs'
          variant='ghost'
          onClick={() => void openInDefaultApp(projectRootOf(path) ?? parentFolder(path), path)}
        >
          <Trans>Open in browser</Trans>
        </Button>
      </div>
      <iframe
        key={src}
        src={src}
        title={baseName(path)}
        sandbox={HTML_SANDBOX}
        referrerPolicy='no-referrer'
        // A page without a background is white in a browser, not the editor's colour.
        className='min-h-0 w-full flex-1 border-0 bg-white'
      />
    </div>
  )
}
