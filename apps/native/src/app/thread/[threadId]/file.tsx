import { useLocalSearchParams } from 'expo-router'

import { FileView } from '@/features/files/file-view'
import { useProject, useThread } from '@/stores/threads'

export default function FileScreen() {
  const { threadId, path } = useLocalSearchParams<{ threadId: string; path: string }>()
  const project = useProject(useThread(threadId)?.projectId)
  return <FileView project={project} path={path} />
}
