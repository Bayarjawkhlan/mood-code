import { useEditor } from '@/features/editor/store'
import { isInside, parentFolder, relativeTo } from '@/features/files/paths'
import { projectRootOf } from '@/features/workspace/project-root'

export const shortId = (id: string) => id.slice(0, 7)

type CommitOfFile = {
  id: string
  parent: string | null
  name: string | null
  parentName: string | null
}

export const placeOf = (path: string) => {
  const project = projectRootOf(path)
  const root = project !== null && isInside(project, path) ? project : parentFolder(path)
  return { root, relativePath: relativeTo(root, path) }
}

// What one commit did to a file. Both sides are from the past, so nothing there can be edited.
export const openCommit = (path: string, gitRoot: string, commit: CommitOfFile, isPreview: boolean) => {
  const { root, relativePath } = placeOf(path)
  const { id, parent, name, parentName } = commit
  const short = shortId(id)
  useEditor.getState().openVersus(
    root,
    relativePath,
    {
      root: gitRoot,
      original: {
        rev: parent ?? id,
        name: parent === null ? null : parentName,
        label: parent === null ? '' : `${short}^`
      },
      modified: { rev: id, name, label: short }
    },
    { isPreview }
  )
}
