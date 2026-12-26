import { Trans, useLingui } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { usePlugins } from '@/features/plugins/store'
import { AgentsStep } from '@/features/setup/components/agents-step'
import { ExtrasStep } from '@/features/setup/components/extras-step'
import { LookStep } from '@/features/setup/components/look-step'
import { ProjectStep } from '@/features/setup/components/project-step'
import { SetupTerminal } from '@/features/setup/components/setup-terminal'
import { StepHeading } from '@/features/setup/components/step-heading'
import { SETUP_STEPS } from '@/features/setup/constants'
import { availableAmong } from '@/features/setup/languages'
import { useSetup } from '@/features/setup/store'
import type { SetupStep } from '@/features/setup/types'
import {
  closeSetup,
  finishSetup,
  installLanguages,
  leaveSetup,
  projectOfSetup,
  showStep,
  stepIndex
} from '@/features/setup/utils'
import { useHasTrafficLights } from '@/features/shell/utils'
import { useWorkspace } from '@/features/workspace/store'

// Not a mount effect: development runs those twice, and quitting on this page must not count as leaving it.
export const Route = createFileRoute('/setup')({
  component: Page,
  onEnter: () => useSetup.setState({ isLeft: false }),
  onLeave: leaveSetup
})

const STEP_BODIES: Record<SetupStep, () => React.ReactNode> = {
  look: LookStep,
  agents: AgentsStep,
  project: ProjectStep,
  extras: ExtrasStep
}

function Page() {
  const navigate = useNavigate()
  const { t } = useLingui()
  const step = useSetup((state) => state.step)
  const isDone = useSetup((state) => state.isDone)
  const languages = useSetup((state) => state.languages)
  const installing = useSetup((state) => state.installing)
  const catalog = usePlugins((state) => state.catalog)
  const installed = usePlugins((state) => state.installed)
  const statuses = usePlugins((state) => state.statuses)
  const downloads = usePlugins((state) => state.downloads)
  const projectId = useSetup((state) => state.projectId)
  const hasProject = useWorkspace((state) => projectOfSetup(state.projects, projectId) !== null)
  const hasTrafficLights = useHasTrafficLights()

  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    headingRef.current?.focus()
  }, [step])

  const index = stepIndex(step)
  const isLast = index === SETUP_STEPS.length - 1
  const toInstall =
    step === 'project'
      ? availableAmong(catalog ?? [], languages ?? [], { installed, statuses, downloads, installing })
      : []

  const handleNext = () => {
    if (toInstall.length > 0) void installLanguages(toInstall)
    if (isLast) finishSetup(navigate)
    else showStep(index + 1)
  }

  const handleSkip = () => {
    if (isLast) finishSetup(navigate)
    else showStep(index + 1)
  }

  const Body = STEP_BODIES[step]
  return (
    <div className='flex h-full flex-col bg-background text-[13px] text-foreground'>
      <header
        data-tauri-drag-region='deep'
        className='flex h-9.5 shrink-0 items-center justify-end border-b border-line bg-rail pr-2 text-sidebar-foreground select-none'
      >
        {/* The traffic lights sit 16px in and take about 54px. */}
        {hasTrafficLights ? <span aria-hidden className='mr-auto w-19.5 shrink-0' /> : null}
        <Button variant='ghost' size='xs' onClick={() => closeSetup(navigate)}>
          {isDone ? <Trans>Close</Trans> : <Trans>Skip the setup</Trans>}
        </Button>
      </header>
      <main key={step} aria-label={t`Setup`} className='min-h-0 flex-1 overflow-y-auto'>
        <div className='mx-auto flex w-full max-w-[820px] flex-col gap-7 px-10 pt-9 pb-12'>
          <StepHeading ref={headingRef} index={index} />
          <Body />
        </div>
      </main>
      <SetupTerminal />
      <footer className='shrink-0 border-t border-line'>
        <div className='mx-auto flex w-full max-w-[820px] items-center gap-2 px-10 py-3'>
          {index > 0 ? (
            <Button variant='outline' onClick={() => showStep(index - 1)}>
              <Trans>Back</Trans>
            </Button>
          ) : null}
          <Button variant='ghost' className='ml-auto' onClick={handleSkip}>
            <Trans>Skip</Trans>
          </Button>
          <Button onClick={handleNext}>
            {isLast ? (
              hasProject ? (
                <Trans>Start a thread</Trans>
              ) : (
                <Trans>Open the Inbox</Trans>
              )
            ) : toInstall.length > 0 ? (
              <Trans>Install and continue</Trans>
            ) : (
              <Trans>Continue</Trans>
            )}
          </Button>
        </div>
      </footer>
    </div>
  )
}
