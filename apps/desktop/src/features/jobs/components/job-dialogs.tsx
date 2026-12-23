import { JobEditorDialog } from './job-editor'
import { MoveDialogs } from './move-dialogs'
import { PastedJobsDialog } from './pasted-jobs-dialog'
import { QueuePopover } from './queue-popover'

export const JobDialogs = () => (
  <>
    <QueuePopover />
    <MoveDialogs />
    <PastedJobsDialog />
    <JobEditorDialog />
  </>
)
