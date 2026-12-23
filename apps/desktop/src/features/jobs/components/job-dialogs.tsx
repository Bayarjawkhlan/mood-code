import { BreakdownDialog } from './breakdown-dialog'
import { CheckDialog } from './check-dialog'
import { IssuePicker } from './issue-picker'
import { JobEditorDialog } from './job-editor'
import { LandDialogs } from './land-dialogs'
import { MoveDialogs } from './move-dialogs'
import { PastedJobsDialog } from './pasted-jobs-dialog'
import { QueuePopover } from './queue-popover'
import { RecipesDialog } from './recipes-dialog'

export const JobDialogs = () => (
  <>
    <QueuePopover />
    <MoveDialogs />
    <PastedJobsDialog />
    <BreakdownDialog />
    <JobEditorDialog />
    <RecipesDialog />
    <LandDialogs />
    <CheckDialog />
    <IssuePicker />
  </>
)
