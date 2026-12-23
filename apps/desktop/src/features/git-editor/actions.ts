import { ChangeSet, Text } from '@codemirror/state'
import type { ChangeSpec } from '@codemirror/state'
import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { docOfId, editDoc, isReadOnlyDoc, saveDoc } from '@/features/editor/buffers'
import { lineChanges, mergeChanges } from '@/features/editor/merge'
import { useStatus } from '@/features/editor/status'
import { useEditor } from '@/features/editor/store'
import { NOT_ON_REMOTE } from '@/features/environments/constants'
import { readFileAt, writeFileAt } from '@/features/environments/utils'
import { baseName } from '@/features/files/paths'
import { PLAIN_FORMAT } from '@/features/files/text'
import { useGit } from '@/features/git/store'
import { offerUndo, sayRefused } from '@/features/git/undo'
import { discardPaths, refreshAll } from '@/features/git/utils'
import { translate } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import { headLines, indexLines, loadBase } from './base'
import type { Changes } from './changes'
import { linesOf } from './lines'
import type { Picked } from './lines'
import { discardedText, stagedText, unstagedText } from './staging'
import type { NoBaseReason } from './types'

// `path` is the file; `docId` is the text on screen, which for a diff is another document than the file's own tab.
export type Shown = { path: string; docId: string }

export const reasonText = (reason: NoBaseReason) => {
  switch (reason) {
    case 'remote':
      return translate(NOT_ON_REMOTE)
    case 'notRepo':
      return t`This file is in no Git repository.`
    case 'link':
      return t`This file is a link. Git keeps where it points, not these lines.`
    case 'submodule':
      return t`This is a repository of its own, so its lines cannot be staged here.`
    case 'filter':
      return t`A Git filter such as Git LFS stores this file in another form. Stage it as a whole in the Git tab.`
    case 'binary':
      return t`This is not a text file, so it has no lines to compare.`
    case 'encoding':
      return t`This file is not UTF-8 text. Stage it as a whole in the Git tab.`
    case 'tooLarge':
      return t`This file is too large to compare with the last commit.`
    case 'conflict':
      return t`This file has conflicts. Solve them first.`
    case 'changed':
      return t`Git changed meanwhile, so nothing was done. Look at the change and try again.`
    case 'failed':
      return t`Git could not read this file.`
  }
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const refresh = (path: string) => {
  void loadBase(path)
  const { root } = useGit.getState()
  if (root !== null) refreshAll(root)
}

const queues = new Map<string, Promise<void>>()

// Two quick clicks each start from the index the one before left.
const inTurn = (path: string, work: () => Promise<void>) => {
  const run = (queues.get(path) ?? Promise.resolve()).then(work)
  queues.set(path, run)
  return run.finally(() => {
    if (queues.get(path) === run) queues.delete(path)
  })
}

const stageNow = async ({ path, docId }: Shown, changes: Changes, picked: Picked, isStaging: boolean) => {
  const base = await loadBase(path)
  if (base.type === 'none') {
    toast.info(reasonText(base.reason))
    return
  }
  // The lines were picked against the commit on screen.
  if (base.head?.id !== changes.base.head?.id) {
    toast.info(reasonText('changed'))
    return
  }
  const { shown, hunks } = changes
  const texts = { head: headLines(base), index: indexLines(base), shown, hunks }
  const text = isStaging ? stagedText(texts, picked) : unstagedText(texts, picked)
  const isGone = docOfId(docId) === null
  if (isStaging && isGone && picked.old.size >= texts.head.length - 1) {
    await ipc.gitStage(base.root, [base.name])
  } else if (!isStaging && base.name === base.headName && text === texts.head.join('\n')) {
    await ipc.gitUnstage(base.root, [base.name])
  } else {
    const format = useStatus.getState().formats[docId] ?? PLAIN_FORMAT
    const outcome = await ipc.gitStageText({ path, index: base.index?.id ?? null, text, format })
    if (outcome.type === 'refused') toast.info(reasonText(outcome.reason))
  }
}

export const stage = (shown: Shown, changes: Changes, picked: Picked, isStaging: boolean) =>
  inTurn(shown.path, async () => {
    try {
      await stageNow(shown, changes, picked, isStaging)
    } catch (error) {
      toast.error(isStaging ? t`Could not stage` : t`Could not unstage`, { description: errorText(error) })
    }
    refresh(shown.path)
  })

const textOf = (text: string) => Text.of(linesOf(text))

// Only the reverted place is put back; null when something else is there now.
const undoing = (reverted: Text, before: Text, now: Text): ChangeSpec | null =>
  now.eq(reverted) ? lineChanges(reverted, before) : mergeChanges(reverted, now, before)

// Answers false after saying so, with the text from before to copy.
const refuse = (path: string, before: Text) => {
  const name = baseName(path)
  sayRefused(t`Not undone: those lines in ${name} changed since. Nothing was touched.`, before.toString())
  return false
}

const undoOnDisk = async (path: string, reverted: Text, before: Text) => {
  const read = await readFileAt(path)
  if (read.type !== 'text') return refuse(path, before)
  const now = textOf(read.text)
  const changes = undoing(reverted, before, now)
  if (!changes) return refuse(path, before)
  const next = ChangeSet.of(changes, now.length).apply(now)
  const outcome = await writeFileAt(path, next.toString(), read.format, { type: 'version', version: read.version })
  return outcome.type === 'written' || refuse(path, before)
}

const undoRevert = async ({ path, docId }: Shown, reverted: Text, before: Text) => {
  const { dirty } = useEditor.getState()
  // Its tab may be closed while the file is open in another one, and unsaved text there comes first.
  const open = [docId, path, `diff:${path}`].filter((id) => docOfId(id) !== null)
  const target = open.find((id) => dirty[id]) ?? open[0]
  const now = target === undefined ? null : docOfId(target)
  if (target === undefined || now === null) {
    const isBack = await undoOnDisk(path, reverted, before)
    refresh(path)
    return isBack
  }
  const changes = undoing(reverted, before, now)
  if (!changes) return refuse(path, before)
  const wasSaved = !dirty[target]
  editDoc(target, changes)
  if (wasSaved) await saveDoc(target, 'typing')
  refresh(path)
  return true
}

export const revert = async (shown: Shown, changes: Changes, picked: Picked) => {
  const { path, docId } = shown
  const { base, doc } = changes
  if (docOfId(docId) === null) {
    if (picked.old.size >= headLines(base).length - 1) await discardPaths(base.root, [base.name])
    else toast.info(t`This file is deleted, so it can only come back as a whole.`)
    return
  }
  if (isReadOnlyDoc(docId)) {
    toast.info(t`This file is open for reading only.`)
    return
  }
  if (base.head === null && picked.shown.size >= changes.shown.length - 1) {
    toast.info(t`This whole file is new. Discard it in the Git tab to delete it.`)
    return
  }
  if (docOfId(docId)?.eq(doc) !== true) return
  const wasSaved = !useEditor.getState().dirty[docId]
  const after = textOf(discardedText({ head: headLines(base), shown: changes.shown, hunks: changes.hunks }, picked))
  editDoc(docId, lineChanges(doc, after))
  const name = baseName(path)
  offerUndo(t`Reverted lines in ${name}`, () => undoRevert(shown, after, doc))
  // Text the user had not saved stays unsaved; otherwise the file on disk follows, if nobody wrote it meanwhile.
  if (wasSaved) await saveDoc(docId, 'typing')
  refresh(path)
}
