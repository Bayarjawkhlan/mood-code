import { useLocalSearchParams } from 'expo-router'

import { FileView } from '@/features/files/file-view'
import { useProject } from '@/stores/threads'

type Params = { projectId: string; path: string; line?: string; column?: string; length?: string }

export default function ProjectFileScreen() {
  const { projectId, path, line, column, length } = useLocalSearchParams<Params>()
  const project = useProject(projectId)
  const mark =
    line === undefined ? undefined : { line: Number(line), column: Number(column ?? 0), length: Number(length ?? 0) }
  return <FileView project={project} path={path} mark={mark} />
}
