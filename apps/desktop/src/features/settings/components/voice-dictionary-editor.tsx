import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { splitSoundsLike } from '@/features/voice/dictionary'
import type { DictationTerm } from '@/lib/ipc'
import { PlusIcon, XIcon } from 'lucide-react'
import { useSettings } from '../store'
import { CommitInput } from './commit-input'

const NEW_TERM: DictationTerm = { term: '', soundsLike: [] }

type VoiceDictionaryEditorProps = { id: string; describedBy: string }

export const VoiceDictionaryEditor = ({ id, describedBy }: VoiceDictionaryEditorProps) => {
  const { t } = useLingui()
  const saved = useSettings((state) => state.voiceDictionary)
  const update = useSettings((state) => state.update)

  const [added, setAdded] = useState<DictationTerm | null>(null)

  const handleChange = (index: number, patch: Partial<DictationTerm>) => {
    const next = { ...(saved[index] ?? added ?? NEW_TERM), ...patch }
    const isNew = index === saved.length
    if (next.term === '') {
      if (isNew) setAdded(next)
      else update({ voiceDictionary: saved.toSpliced(index, 1) })
    } else {
      update({ voiceDictionary: saved.toSpliced(index, 1, next) })
      if (isNew) setAdded(null)
    }
    return Promise.resolve()
  }

  const handleRemove = (index: number) => {
    if (index === saved.length) setAdded(null)
    else update({ voiceDictionary: saved.toSpliced(index, 1) })
  }

  const rows = added ? [...saved, added] : saved
  return (
    <div id={id} role='group' aria-describedby={describedBy} className='flex w-full flex-col gap-1.5'>
      {rows.map((entry, index) => {
        const rowId = `${id}-${index}`
        return (
          <div key={rowId} className='flex items-center gap-1.5'>
            <label htmlFor={`${rowId}-term`} className='sr-only'>
              <Trans>Word or name</Trans>
            </label>
            <CommitInput
              id={`${rowId}-term`}
              value={entry.term}
              placeholder='Tauri'
              className='w-48'
              onCommit={(term) => handleChange(index, { term: term.trim() })}
            />
            <label htmlFor={`${rowId}-sounds`} className='sr-only'>
              <Trans>Sounds like</Trans>
            </label>
            <CommitInput
              id={`${rowId}-sounds`}
              value={entry.soundsLike.join(', ')}
              placeholder={t`Sounds like, for example: tory, tour e`}
              className='min-w-0 flex-1'
              onCommit={(text) => handleChange(index, { soundsLike: splitSoundsLike(text) })}
            />
            <IconTooltip label={t`Remove`}>
              <Button
                type='button'
                variant='ghost'
                size='icon-sm'
                aria-label={entry.term ? t`Remove ${entry.term}` : t`Remove word`}
                onClick={() => handleRemove(index)}
                className='text-muted-foreground hover:text-destructive'
              >
                <XIcon />
              </Button>
            </IconTooltip>
          </div>
        )
      })}
      <div>
        <Button
          type='button'
          variant='ghost'
          size='sm'
          disabled={added !== null}
          onClick={() => setAdded(NEW_TERM)}
          className='text-[13px] text-muted-foreground'
        >
          <PlusIcon data-icon='inline-start' />
          <Trans>Add word</Trans>
        </Button>
      </div>
    </div>
  )
}
