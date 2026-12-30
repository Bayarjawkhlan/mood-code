import { FileView } from '@/features/previews/components/file-view'
import { useFileView } from '@/features/previews/view-mode'
import { CodeEditor } from './code-editor'

type FileTabViewProps = { groupId: string; path: string }

export const FileTabView = ({ groupId, path }: FileTabViewProps) => {
  const view = useFileView(path)
  return view === 'code' ? (
    <CodeEditor groupId={groupId} path={path} />
  ) : (
    <FileView key={path} groupId={groupId} path={path} />
  )
}
