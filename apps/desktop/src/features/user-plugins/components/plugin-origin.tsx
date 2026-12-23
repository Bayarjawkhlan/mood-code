import type { UserPluginSource } from '@/lib/ipc'

const COMMIT_CHARS = 10

export const PluginOrigin = ({ source }: { source: UserPluginSource }) => (
  <p className='font-mono text-[12px] break-all text-muted-foreground select-text'>
    {source.type === 'folder'
      ? source.path
      : `${source.url} · ${source.label} · ${source.commit.slice(0, COMMIT_CHARS)}`}
  </p>
)
