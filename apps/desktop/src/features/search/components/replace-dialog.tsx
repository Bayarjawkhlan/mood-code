import { plural } from '@lingui/core/macro'
import { Plural, Trans, useLingui } from '@lingui/react/macro'
import { useRef } from 'react'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog'
import { useSearch } from '../store'
import { replacePlanned } from '../utils'
import { FileNames } from './file-names'

export const ReplaceDialog = ({ root }: { root: string }) => {
  const { t } = useLingui()
  const replaceRef = useRef<HTMLButtonElement>(null)
  const plan = useSearch((state) => state.plan)
  const query = useSearch((state) => state.query)
  const replacement = useSearch((state) => state.replacement)
  const setPlan = useSearch((state) => state.setPlan)

  if (!plan) return null
  const { picks, unsaved, unticked, locked, leftOut, isPartial } = plan
  const matches = plural(plan.matches, { one: '# match', other: '# matches' })
  const files = plural(picks.length, { one: '# file', other: '# files' })
  const notSearched = leftOut.reduce((total, group) => total + group.count, 0)
  return (
    <AlertDialog open onOpenChange={(open) => !open && setPlan(null)}>
      <AlertDialogContent
        // The key that opened the question may still be held down.
        onKeyDown={(event) => {
          if (event.repeat && (event.key === 'Enter' || event.key === ' ')) event.preventDefault()
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          replaceRef.current?.focus()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>{t`Replace ${matches} in ${files}?`}</AlertDialogTitle>
          <AlertDialogDescription className='break-words'>
            {replacement === '' ? (
              <Trans>“{query}” is removed.</Trans>
            ) : (
              <Trans>
                “{query}” becomes “{replacement}”.
              </Trans>
            )}{' '}
            <Trans>You can undo it for 7 days.</Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        {unsaved + unticked.length + locked.length + notSearched > 0 ? (
          <ul className='flex list-disc flex-col gap-1 pl-4 text-[13px] text-fg2'>
            {unsaved > 0 ? (
              <li>
                <Plural
                  value={unsaved}
                  one='# file has unsaved edits. It changes in the editor and stays unsaved.'
                  other='# files have unsaved edits. They change in the editor and stay unsaved.'
                />
              </li>
            ) : null}
            {unticked.length > 0 ? (
              <li>
                <Plural value={unticked.length} one='# file is not ticked:' other='# files are not ticked:' />{' '}
                <FileNames paths={unticked.map((file) => file.path)} />
              </li>
            ) : null}
            {locked.length > 0 ? (
              <li>
                <Plural value={locked.length} one='# file may not be changed:' other='# files may not be changed:' />{' '}
                <FileNames paths={locked.map((file) => file.path)} />
              </li>
            ) : null}
            {notSearched > 0 ? (
              <li>
                <Plural value={notSearched} one='# file was not searched.' other='# files were not searched.' />
              </li>
            ) : null}
            {isPartial ? (
              <li>
                <Trans>
                  These are not all of them: the other computer can only name a part at a time. The rest is listed
                  afterwards.
                </Trans>
              </li>
            ) : null}
          </ul>
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <AlertDialogAction ref={replaceRef} disabled={picks.length === 0} onClick={() => void replacePlanned(root)}>
            <Trans>Replace</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
