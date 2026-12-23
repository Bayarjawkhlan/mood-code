import { Trans, useLingui } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { ChevronLeftIcon, XIcon } from 'lucide-react'

type DialogFrameProps = {
  title: string
  description: string
  onBack?: () => void
  onClose: () => void
  children: ReactNode
}

export const DialogFrame = ({ title, description, onBack, onClose, children }: DialogFrameProps) => {
  const { t } = useLingui()

  return (
    <Dialog open onOpenChange={(open) => (open ? null : onClose())}>
      <DialogContent
        showCloseButton={false}
        // A click beside a long form must not throw its text away.
        onInteractOutside={(event) => event.preventDefault()}
        // Without a field to type in, nothing is focused, so Enter cannot press a button nobody chose.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
        }}
        className='@container flex max-h-[min(780px,calc(100dvh-2rem))] w-[min(720px,calc(100vw-2rem))] max-w-none flex-col gap-0 overflow-hidden p-0 sm:max-w-none'
      >
        <header className='flex shrink-0 items-center gap-2 border-b border-line px-4 py-3 @min-[34rem]:px-6'>
          {onBack ? (
            <Button type='button' size='sm' variant='ghost' className='-ml-2' onClick={onBack}>
              <ChevronLeftIcon data-icon='inline-start' />
              <Trans>Back</Trans>
            </Button>
          ) : null}
          <div className='flex min-w-0 flex-1 flex-col gap-0.5'>
            <DialogTitle className='truncate'>{title}</DialogTitle>
            <DialogDescription className='text-[12.5px]'>{description}</DialogDescription>
          </div>
          <DialogClose asChild>
            <Button type='button' size='icon-sm' variant='ghost' aria-label={t`Close`}>
              <XIcon />
            </Button>
          </DialogClose>
        </header>
        {children}
      </DialogContent>
    </Dialog>
  )
}

export const DialogBody = ({ children }: { children: ReactNode }) => (
  <div className='flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-4 @min-[34rem]:px-6'>{children}</div>
)

export const DialogActions = ({ children }: { children: ReactNode }) => (
  <footer className='flex shrink-0 items-center justify-end gap-2 border-t border-line px-4 py-3 @min-[34rem]:px-6'>
    {children}
  </footer>
)
