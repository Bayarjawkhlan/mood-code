import { Trans } from '@lingui/react/macro'
import { useEffect, useRef } from 'react'
import { createFileRoute } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import { Spinner } from '@/components/ui/spinner'
import { InstallDialog } from '@/features/skills/components/install-dialog'
import { SkillDetailDialog } from '@/features/skills/components/skill-detail-dialog'
import { SkillRow } from '@/features/skills/components/skill-row'
import { SkillsHeader } from '@/features/skills/components/skills-header'
import { SkillsToolbar } from '@/features/skills/components/skills-toolbar'
import { visibleSkills } from '@/features/skills/filter'
import { useSkills } from '@/features/skills/store'
import { loadSkills, watchFindKey, watchSkills } from '@/features/skills/utils'
import { useWorkspace } from '@/features/workspace/store'
import { SparklesIcon } from 'lucide-react'

export const Route = createFileRoute('/skills')({ component: Page })

function Page() {
  const scan = useSkills((state) => state.scan)
  const tab = useSkills((state) => state.tab)
  const agent = useSkills((state) => state.agent)
  const projectId = useSkills((state) => state.projectId)
  const query = useSkills((state) => state.query)
  const openSkillId = useSkills((state) => state.openSkillId)
  const isInstallOpen = useSkills((state) => state.isInstallOpen)
  const openSkill = useSkills((state) => state.openSkill)
  const setInstallOpen = useSkills((state) => state.setInstallOpen)
  const clearFilters = useSkills((state) => state.clearFilters)
  const setQuery = useSkills((state) => state.setQuery)
  const projects = useWorkspace((state) => state.projects)

  const searchRef = useRef<HTMLInputElement>(null)
  const hasMounted = useRef(false)

  useEffect(() => watchSkills(), [])

  useEffect(() => watchFindKey(() => searchRef.current), [])

  useEffect(() => {
    if (hasMounted.current) void loadSkills()
    hasMounted.current = true
  }, [projects])

  if (scan === null) {
    return (
      <div className='flex h-full min-w-0 flex-col'>
        <SkillsHeader scan={null} />
        <div className='flex flex-1 items-center justify-center'>
          <Spinner />
        </div>
        {isInstallOpen ? <InstallDialog onClose={() => setInstallOpen(false)} /> : null}
      </div>
    )
  }

  const filters = { tab, agent, projectId, query }
  const shown = visibleSkills(scan.skills, filters)
  const openSkillEntry = scan.skills.find((skill) => skill.id === openSkillId) ?? null
  const isFiltered = query.trim() !== '' || agent !== null || projectId !== null
  return (
    <div className='flex h-full min-w-0 flex-col'>
      <SkillsHeader scan={scan} />
      <SkillsToolbar skills={scan.skills} filters={filters} resultCount={shown.length} searchRef={searchRef} />
      {shown.length > 0 ? (
        <ul className='min-h-0 flex-1 overflow-y-auto px-2 py-2'>
          {shown.map((skill) => (
            <SkillRow key={skill.id} skill={skill} onOpen={() => openSkill(skill.id)} />
          ))}
        </ul>
      ) : (
        <Empty className='min-h-0 flex-1'>
          <EmptyHeader>
            <EmptyMedia variant='icon'>
              <SparklesIcon />
            </EmptyMedia>
            <EmptyTitle>
              {scan.skills.length === 0 ? <Trans>No skills yet</Trans> : <Trans>No skills match</Trans>}
            </EmptyTitle>
            <EmptyDescription>
              {scan.skills.length === 0 ? (
                <Trans>
                  Skills teach your agents a task. Install one from a link, or add a folder with a SKILL.md to a skill
                  folder.
                </Trans>
              ) : (
                <Trans>Try another tab, or clear the search and filters.</Trans>
              )}
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            {scan.skills.length > 0 && isFiltered ? (
              <Button
                variant='secondary'
                size='sm'
                onClick={() => {
                  clearFilters()
                  setQuery('')
                }}
              >
                <Trans>Clear search and filters</Trans>
              </Button>
            ) : scan.skills.length === 0 ? (
              <Button size='sm' onClick={() => setInstallOpen(true)}>
                <Trans>Install from link</Trans>
              </Button>
            ) : null}
          </EmptyContent>
        </Empty>
      )}
      {openSkillEntry ? (
        <SkillDetailDialog skill={openSkillEntry} home={scan.home} onClose={() => openSkill(null)} />
      ) : null}
      {isInstallOpen ? <InstallDialog onClose={() => setInstallOpen(false)} /> : null}
    </div>
  )
}
