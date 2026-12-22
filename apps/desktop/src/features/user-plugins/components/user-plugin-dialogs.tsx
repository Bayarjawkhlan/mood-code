import { useUserPlugins } from '../store'
import { PluginLinkDialog } from './plugin-link-dialog'
import { PluginOpenLinkDialog, ProblemsDialog, RemoveUserPluginDialog, RunResultDialog } from './plugin-notices'
import { PluginReviewDialog } from './plugin-review-dialog'
import { UserPluginDetailDialog } from './user-plugin-detail-dialog'

// App-wide: a tool can ask for a link and a command can show its output from any page.
export const UserPluginDialogs = () => {
  const {
    plugins,
    isLinkOpen,
    review,
    detailId,
    removeId,
    linkRequest,
    runResult,
    problems,
    setLinkOpen,
    setReview,
    openDetail,
    openRemove,
    askForLink,
    showRun,
    showProblems
  } = useUserPlugins()

  const detail = plugins?.find((plugin) => plugin.id === detailId)
  const removing = plugins?.find((plugin) => plugin.id === removeId)
  return (
    <>
      {detail ? <UserPluginDetailDialog key={detail.id} plugin={detail} onClose={() => openDetail(null)} /> : null}
      {removing ? <RemoveUserPluginDialog plugin={removing} onClose={() => openRemove(null)} /> : null}
      {isLinkOpen ? <PluginLinkDialog onClose={() => setLinkOpen(false)} /> : null}
      {review ? <PluginReviewDialog key={review.token} review={review} onClose={() => setReview(null)} /> : null}
      {problems ? <ProblemsDialog problems={problems} onClose={() => showProblems(null)} /> : null}
      {runResult ? <RunResultDialog result={runResult} onClose={() => showRun(null)} /> : null}
      {linkRequest ? <PluginOpenLinkDialog request={linkRequest} onClose={() => askForLink(null)} /> : null}
    </>
  )
}
