import { Trans, useLingui } from '@lingui/react/macro'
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
import { useTranslate } from '@/lib/i18n'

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
  const { t } = useLingui()
  const translate = useTranslate()
  const [message, setMessage] = useState(draft.message)

  const handleSubmit = () => {
    if (message.trim() !== '') void commitDraft(root, message, draft.plan)
  }

  const canSubmit = message.trim() !== ''
  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            <Trans>Commit message</Trans>
          </DialogTitle>
          <DialogDescription>
            <Trans>Written from your changes. Edit it before committing.</Trans>
          </DialogDescription>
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
          aria-label={t`Commit message`}
          placeholder={t`feat(scope): what changed`}
          className="min-h-32 font-mono text-xs"
        />
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            <Trans>Cancel</Trans>
          </Button>
          <Button onClick={handleSubmit} disabled={!canSubmit}>
            {translate(PLAN_LABELS[draft.plan])}
            <Kbd className="bg-primary-foreground/15 text-primary-foreground">⌘↵</Kbd>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
