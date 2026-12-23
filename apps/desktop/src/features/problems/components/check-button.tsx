import { Trans } from '@lingui/react/macro'
import { useState } from 'react'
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
import { useSettings } from '@/features/settings/store'
import type { ActiveLocation } from '@/features/workspace/types'
import { answerCheck, checkKeyOf, checkProject } from '../utils'

export const CheckButton = ({ location }: { location: ActiveLocation }) => {
  const key = checkKeyOf(location)
  const isAllowed = useSettings((state) => state.projectChecks[key])
  const [isAsking, setIsAsking] = useState(false)
  const name = location.project?.name ?? location.name

  const handleCheck = () => {
    if (isAllowed) void checkProject(location)
    else setIsAsking(true)
  }

  const handleAllow = () => {
    answerCheck(key, true)
    void checkProject(location)
  }

  return (
    <>
      {isAllowed === false ? (
        <p className='flex-1 text-[12px] text-muted-foreground'>
          <Trans>You turned checks off for this project.</Trans>{' '}
          <button type='button' onClick={() => setIsAsking(true)} className='rounded-sm underline focus-ring'>
            <Trans>Change</Trans>
          </button>
        </p>
      ) : (
        <Button size='xs' variant='outline' onClick={handleCheck}>
          <Trans>Check the project</Trans>
        </Button>
      )}
      <AlertDialog open={isAsking} onOpenChange={setIsAsking}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>
              <Trans>Let checks run code from {name}?</Trans>
            </AlertDialogTitle>
            <AlertDialogDescription>
              <Trans>
                A check runs the project’s own TypeScript and “cargo check”. Cargo also runs build scripts and macros:
                programs from the project and its packages, which can do anything on this Mac that you can. Say yes only
                if you trust this code. Your answer is kept for this project.
              </Trans>
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={() => answerCheck(key, false)}>
              <Trans>Never check it</Trans>
            </AlertDialogCancel>
            <AlertDialogAction onClick={handleAllow}>
              <Trans>Check the project</Trans>
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
