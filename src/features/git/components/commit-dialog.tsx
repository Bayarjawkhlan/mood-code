import { useState } from 'react'

import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { Kbd } from '@/components/ui/kbd'
import { Textarea } from '@/components/ui/textarea'

import { PLAN_LABELS } from '../constants'
import { useGit } from '../store'
import type { CommitDraft } from '../types'
import { commitDraft } from '../utils'

type CommitDialogProps = { root: string }

export const CommitDialog = ({ root }: CommitDialogProps) => {
  const draft = useGit((state) => state.draft)
  const setDraft = useGit((state) => state.setDraft)

  if (!draft) return null
  return <CommitDialogBody key={draft.message} root={root} draft={draft} onClose={() => setDraft(null)} />
}

type CommitDialogBodyProps = { root: string; draft: CommitDraft; onClose: () => void }

const CommitDialogBody = ({ root, draft, onClose }: CommitDialogBodyProps) => {
  const [message, setMessage] = useState(draft.message)

  const handleSubmit = () => {
    if (message.trim() !== '') void commitDraft(root, message, draft.plan)
  }

  const canSubmit = message.trim() !== ''
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Commit message</DialogTitle>
          <DialogDescription>Written from your changes. Edit it before committing.</DialogDescription>
        </DialogHeader>
        <Textarea
          autoFocus
          value={message}
          onChange={(event) => setMessage(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
              event.preventDefault()
              handleSubmit()
            }
          }}
          aria-label="Commit message"
          placeholder="feat(scope): what changed"
          className="min-h-32 font-mono text-xs"
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={!canSubmit}>
            {PLAN_LABELS[draft.plan]}
            <Kbd className="bg-primary-foreground/15 text-primary-foreground">⌘↵</Kbd>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
