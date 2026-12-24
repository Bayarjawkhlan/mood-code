import { useEffect, useState } from 'react'
import { NotedDiff } from '@/features/review-notes/components/noted-diff'
import type { FileVersions } from '@/features/review-notes/notes'
import { ipc } from '@/lib/ipc'
import type { PrFile } from '@/lib/ipc'
import { errorText } from '../utils'

type Load = { key: string } & ({ status: 'ready'; versions: FileVersions } | { status: 'failed'; message: string })

type PrFileDiffProps = { repo: string; base: string; head: string; file: PrFile; reviewKey: string }

export const PrFileDiff = ({ repo, base, head, file, reviewKey }: PrFileDiffProps) => {
  const [load, setLoad] = useState<Load | null>(null)

  const { path } = file
  const originalPath = file.previousPath ?? path
  const key = `${base}:${originalPath}→${head}:${file.path}`

  useEffect(() => {
    let isCurrent = true
    const original = file.status === 'added' ? Promise.resolve(null) : ipc.prFileText(repo, base, originalPath)
    const modified = file.status === 'removed' ? Promise.resolve(null) : ipc.prFileText(repo, head, file.path)
    Promise.all([original, modified])
      .then(([before, after]) => {
        if (isCurrent) setLoad({ key, status: 'ready', versions: { original: before ?? '', modified: after ?? '' } })
      })
      .catch((error: unknown) => {
        if (isCurrent) setLoad({ key, status: 'failed', message: errorText(error) })
      })
    return () => {
      isCurrent = false
    }
  }, [repo, base, head, originalPath, file.path, file.status, key])

  if (load?.key === key && load.status === 'failed') {
    return <p className='p-4 text-sm text-muted-foreground'>{load.message}</p>
  }
  const versions = load?.key === key && load.status === 'ready' ? load.versions : null
  return <NotedDiff path={path} versions={versions} reviewKey={reviewKey} />
}
