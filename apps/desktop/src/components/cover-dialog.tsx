import { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { cn } from '@/lib/utils'

type CoverDialogProps = {
  labelledBy: string
  describedBy?: string
  className?: string
  onEscape?: () => void
  children: React.ReactNode
}

// A native modal dialog, because only the browser's top layer is above every toast, menu and dialog of the app, and
// because it makes all of them inert.
export const CoverDialog = ({ labelledBy, describedBy, className, onEscape, children }: CoverDialogProps) => {
  const ref = useRef<HTMLDialogElement>(null)

  // A layout effect, so closing gives the focus back before React takes the element out of the page.
  useLayoutEffect(() => {
    const dialog = ref.current
    if (!dialog) return
    const controller = new AbortController()
    dialog.showModal()
    // Pressing Escape twice closes a dialog whatever `cancel` says.
    dialog.addEventListener('close', () => dialog.showModal(), { signal: controller.signal })
    return () => {
      controller.abort()
      dialog.close()
    }
  }, [])

  const handleCancel = (event: React.SyntheticEvent) => {
    event.preventDefault()
    onEscape?.()
  }

  // Radix listens on the document: a press or a focus in here would close the dialog the user has open underneath.
  const handleOutside = (event: React.SyntheticEvent) => event.stopPropagation()

  return createPortal(
    <dialog
      ref={ref}
      // Tells the focus keeper that the focus is in good hands.
      role='dialog'
      data-state='open'
      tabIndex={-1}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      onCancel={handleCancel}
      onPointerDown={handleOutside}
      onFocus={handleOutside}
      className={cn(
        'pointer-events-auto fixed inset-0 m-0 h-dvh max-h-none w-dvw max-w-none border-0 bg-transparent p-0 text-foreground outline-none backdrop:bg-transparent',
        className
      )}
    >
      {children}
    </dialog>,
    document.body
  )
}
