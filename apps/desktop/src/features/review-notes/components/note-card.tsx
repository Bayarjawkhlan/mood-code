import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'
import { MessageSquareTextIcon, PencilIcon, Trash2Icon } from 'lucide-react'
import { rangeLabel } from '../notes'
import type { LineRange, ReviewNote } from '../types'

const CARD = 'my-1 flex max-w-2xl flex-col gap-1.5 rounded-md border bg-popover p-2 text-popover-foreground shadow-xs'

const LinesLabel = ({ range }: { range: LineRange }) => {
  const lines = rangeLabel(range)
  return range.from === range.to ? <Trans>Line {lines}</Trans> : <Trans>Lines {lines}</Trans>
}

type NoteCardProps = { note: ReviewNote; onEdit: () => void; onDelete: () => void }

export const NoteCard = ({ note, onEdit, onDelete }: NoteCardProps) => {
  const { t } = useLingui()

  return (
    <div className={`${CARD} group/note`}>
      <div className='flex items-center gap-1.5 text-[11px] text-muted-foreground'>
        <MessageSquareTextIcon className='size-3.5 shrink-0' />
        <LinesLabel range={note} />
        {note.outdated ? (
          <Badge variant='outline' className='h-4 px-1.5 text-[10px] text-git-modified'>
            <Trans>Outdated</Trans>
          </Badge>
        ) : null}
        <span className='ml-auto flex gap-0.5 opacity-0 transition-opacity group-focus-within/note:opacity-100 group-hover/note:opacity-100'>
          <IconTooltip label={t`Edit note`}>
            <button type='button' aria-label={t`Edit note`} onClick={onEdit} className='icon-action size-5! focus-ring'>
              <PencilIcon />
            </button>
          </IconTooltip>
          <IconTooltip label={t`Delete note`}>
            <button
              type='button'
              aria-label={t`Delete note`}
              onClick={onDelete}
              className='icon-action size-5! focus-ring'
            >
              <Trash2Icon />
            </button>
          </IconTooltip>
        </span>
      </div>
      <p className='text-[13px] whitespace-pre-wrap text-foreground select-text'>{note.text}</p>
    </div>
  )
}

type NoteEditorProps = {
  range: LineRange
  initialText: string
  isNew: boolean
  onChange: (text: string) => void
  onSave: (text: string) => void
  onCancel: () => void
}

export const NoteEditor = ({ range, initialText, isNew, onChange, onSave, onCancel }: NoteEditorProps) => {
  const { t } = useLingui()

  const textRef = useRef<HTMLTextAreaElement>(null)
  const [text, setText] = useState(initialText)

  // The widget renders before CodeMirror puts it in the page, and a detached textarea cannot take focus.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const area = textRef.current
      if (!area) return
      area.focus()
      area.setSelectionRange(area.value.length, area.value.length)
    })
    return () => cancelAnimationFrame(frame)
  }, [])

  const handleSave = () => {
    if (text.trim()) onSave(text.trim())
  }

  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
      event.preventDefault()
      event.stopPropagation()
      handleSave()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      onCancel()
    }
  }

  return (
    <div className={CARD}>
      <div className='flex items-center gap-1.5 text-[11px] text-muted-foreground'>
        <MessageSquareTextIcon className='size-3.5 shrink-0' />
        <LinesLabel range={range} />
      </div>
      <Textarea
        ref={textRef}
        value={text}
        aria-label={t`Review note`}
        placeholder={t`Write a note for the agent…`}
        onChange={(event) => {
          setText(event.target.value)
          onChange(event.target.value)
        }}
        onKeyDown={handleKeyDown}
        className='max-h-60 min-h-14 resize-none text-[13px]'
      />
      <div className='flex items-center justify-end gap-1.5'>
        <span className='mr-auto text-[11px] text-muted-foreground'>
          <Trans>⌘↵ to save</Trans>
        </span>
        <Button size='sm' variant='ghost' className='h-6 px-2 text-xs' onClick={onCancel}>
          <Trans>Cancel</Trans>
        </Button>
        <Button size='sm' className='h-6 px-2 text-xs' disabled={!text.trim()} onClick={handleSave}>
          {isNew ? <Trans>Add note</Trans> : <Trans>Save</Trans>}
        </Button>
      </div>
    </div>
  )
}
