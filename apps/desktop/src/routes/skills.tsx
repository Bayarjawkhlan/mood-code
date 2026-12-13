import { useEffect, useRef } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { ConfigsSection } from '@/features/agent-hub/components/configs-section'
import { HooksSection } from '@/features/agent-hub/components/hooks-section'
import { HubSidebar } from '@/features/agent-hub/components/hub-sidebar'
import { InstructionsSection } from '@/features/agent-hub/components/instructions-section'
import { LeaveDialog } from '@/features/agent-hub/components/leave-dialog'
import { NewSkillDialog } from '@/features/agent-hub/components/new-skill-dialog'
import { OverviewSection } from '@/features/agent-hub/components/overview-section'
import { ReviewDialog } from '@/features/agent-hub/components/review-dialog'
import { SkillsSection } from '@/features/agent-hub/components/skills-section'
import { useHub } from '@/features/agent-hub/store'
import { loadEverything, watchHub } from '@/features/agent-hub/utils'
import { loadSkills, watchSkills } from '@/features/skills/utils'
import { useWorkspace } from '@/features/workspace/store'

export const Route = createFileRoute('/skills')({ component: Page })

function Page() {
  const section = useHub((state) => state.section)
  const projects = useWorkspace((state) => state.projects)

  const hasMounted = useRef(false)

  useEffect(() => watchSkills(), [])

  useEffect(() => watchHub(), [])

  useEffect(() => {
    if (hasMounted.current) {
      void loadSkills()
      void loadEverything()
    }
    hasMounted.current = true
  }, [projects])

  return (
    <div className='flex h-full min-w-0'>
      <HubSidebar />
      {section === 'overview' ? (
        <OverviewSection />
      ) : section === 'skills' ? (
        <SkillsSection />
      ) : section === 'instructions' ? (
        <InstructionsSection />
      ) : section === 'hooks' ? (
        <HooksSection />
      ) : (
        <ConfigsSection />
      )}
      <LeaveDialog />
      <ReviewDialog />
      <NewSkillDialog />
    </div>
  )
}
