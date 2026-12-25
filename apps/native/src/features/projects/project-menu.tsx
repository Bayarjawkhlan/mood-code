import type { ReactNode } from 'react'

import { type MenuAction, MenuView } from '@expo/ui/community/menu'
import { useLingui } from '@lingui/react/macro'
import { CAPABILITY_FILES, CAPABILITY_PROJECTS, CAPABILITY_SEARCH, type ProjectView } from '@mood-code/protocol'
import { router } from 'expo-router'

import { changeProject, setHidden } from '@/features/projects/actions'
import { isHidden } from '@/features/projects/utils'
import { useCapability } from '@/stores/connection'
import { useTheme } from '@/theme/use-theme'

type Props = { project: ProjectView; onLeave: (go: () => void) => void; children: ReactNode }

export function ProjectMenu({ project, onLeave, children }: Props) {
  const theme = useTheme()
  const { t } = useLingui()
  const canChange = useCapability(CAPABILITY_PROJECTS)
  const canFiles = useCapability(CAPABILITY_FILES)
  const canSearch = useCapability(CAPABILITY_SEARCH)
  const projectId = project.id
  const isLocal = project.environmentName === undefined
  const actions: MenuAction[] = [
    { id: 'newThread', title: t`New thread`, image: 'square.and.pencil' },
    { id: 'open', title: t`Open project`, image: 'folder' },
    ...(canFiles ? [{ id: 'files', title: t`Files`, image: 'doc.text' as const }] : []),
    ...(canSearch ? [{ id: 'search', title: t`Search in files`, image: 'magnifyingglass' as const }] : []),
    ...(canChange && isLocal
      ? [
          project.pinned
            ? { id: 'pin', title: t`Unpin`, image: 'pin.slash' as const }
            : { id: 'pin', title: t`Pin`, image: 'pin' as const }
        ]
      : []),
    ...(canChange
      ? [
          isHidden(project)
            ? { id: 'hide', title: t`Show in the list`, image: 'eye' as const }
            : { id: 'hide', title: t`Hide`, image: 'eye.slash' as const }
        ]
      : [])
  ]
  const choose = (id: string) => {
    if (id === 'newThread') onLeave(() => router.push({ pathname: '/new-thread', params: { projectId } }))
    if (id === 'open') onLeave(() => router.push({ pathname: '/project/[projectId]', params: { projectId } }))
    if (id === 'files') onLeave(() => router.push({ pathname: '/project/[projectId]/files', params: { projectId } }))
    if (id === 'search') onLeave(() => router.push({ pathname: '/project/[projectId]/search', params: { projectId } }))
    if (id === 'pin') void changeProject(projectId, { type: 'pinned', pinned: !project.pinned })
    if (id === 'hide') void setHidden(project, !isHidden(project))
  }
  return (
    <MenuView
      title={project.name}
      actions={actions}
      colorScheme={theme.scheme}
      onPressAction={({ nativeEvent }) => choose(nativeEvent.event)}
    >
      {children}
    </MenuView>
  )
}
