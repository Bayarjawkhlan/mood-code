import { Plural, Trans } from '@lingui/react/macro'
import { useEffect, useRef, useState } from 'react'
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
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { useSettings } from '@/features/settings/store'
import { useImportQuestion } from '../import-moves'
import type { ImportAnswer } from '../import-moves'

const MAX_SHOWN_FILES = 6

export const UpdateImportsDialog = () => {
  const { question, isOpen } = useImportQuestion()
  const updateRef = useRef<HTMLButtonElement>(null)
  const [isRemembered, setIsRemembered] = useState(false)

  // A tree that goes away takes the name field with it, so nobody is left to answer.
  useEffect(() => () => useImportQuestion.getState().question?.answer('cancel'), [])

  const handleAnswer = (answer: ImportAnswer) => {
    if (isRemembered && answer !== 'cancel')
      useSettings.getState().update({ updateImportsOnMove: answer === 'update' ? 'always' : 'never' })
    setIsRemembered(false)
    question?.answer(answer)
  }

  const files = question?.files ?? []
  const moved = question?.moved ?? ''
  const more = files.length - MAX_SHOWN_FILES
  return (
    <AlertDialog open={isOpen} onOpenChange={(open) => !open && handleAnswer('cancel')}>
      <AlertDialogContent
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          updateRef.current?.focus()
        }}
      >
        <AlertDialogHeader>
          <AlertDialogTitle>
            <Plural value={files.length} one='Update the imports in # file?' other='Update the imports in # files?' />
          </AlertDialogTitle>
          <AlertDialogDescription>
            <Trans>These files import “{moved}” or are imported by it.</Trans>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <ul className='min-w-0 space-y-0.5 text-[13px] text-muted-foreground'>
          {files.slice(0, MAX_SHOWN_FILES).map((file) => (
            <li key={file} title={file} className='truncate'>
              {file}
            </li>
          ))}
          {more > 0 ? (
            <li>
              <Plural value={more} one='and # more' other='and # more' />
            </li>
          ) : null}
        </ul>
        <Label className='font-normal'>
          <Checkbox checked={isRemembered} onCheckedChange={(checked) => setIsRemembered(checked === true)} />
          <Trans>Do this from now on without asking</Trans>
        </Label>
        <AlertDialogFooter>
          <AlertDialogCancel>
            <Trans>Cancel</Trans>
          </AlertDialogCancel>
          <Button variant='outline' onClick={() => handleAnswer('leave')}>
            <Trans>Leave them</Trans>
          </Button>
          <AlertDialogAction ref={updateRef} onClick={() => handleAnswer('update')}>
            <Trans>Update imports</Trans>
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
