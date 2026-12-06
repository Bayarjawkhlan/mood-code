import { FileIcon, FolderIcon, XIcon } from 'lucide-react'

import {
  Attachment,
  AttachmentAction,
  AttachmentActions,
  AttachmentContent,
  AttachmentMedia,
  AttachmentTitle
} from '@/components/ui/attachment'
import { IconTooltip } from '@/features/shortcuts/components/icon-button'

import type { ComposerAttachment } from '../types'

type AttachmentChipsProps = { attachments: Array<ComposerAttachment>; onRemove: (path: string) => void }

export const AttachmentChips = ({ attachments, onRemove }: AttachmentChipsProps) => (
  <ul className="flex flex-wrap gap-1.5 px-3 pt-3" aria-label="Attached files and folders">
    {attachments.map((attachment) => (
      <li key={attachment.path} title={attachment.path}>
        <Attachment size="xs" className="max-w-64 min-w-0 bg-background pr-0.5">
          <AttachmentMedia>{attachment.isDir ? <FolderIcon /> : <FileIcon />}</AttachmentMedia>
          <AttachmentContent>
            <AttachmentTitle className="font-normal">{attachment.name}</AttachmentTitle>
          </AttachmentContent>
          <AttachmentActions>
            <IconTooltip label="Remove" side="top">
              <AttachmentAction aria-label={`Remove ${attachment.name}`} onClick={() => onRemove(attachment.path)}>
                <XIcon />
              </AttachmentAction>
            </IconTooltip>
          </AttachmentActions>
        </Attachment>
      </li>
    ))}
  </ul>
)
