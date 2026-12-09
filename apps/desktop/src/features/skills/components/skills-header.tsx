import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/features/shell/components/page-header'
import { IconButton } from '@/features/shortcuts/components/icon-button'
import type { SkillScan } from '@/lib/ipc'
import { cn } from '@/lib/utils'
import { LinkIcon, RefreshCwIcon } from 'lucide-react'
import { useSkills } from '../store'
import { loadSkills } from '../utils'
import { SkillFoldersPopover } from './skill-folders-popover'

export const SkillsHeader = ({ scan }: { scan: SkillScan | null }) => {
  const { t } = useLingui()
  const isScanning = useSkills((state) => state.isScanning)
  const setInstallOpen = useSkills((state) => state.setInstallOpen)

  return (
    <PageHeader>
      <h1 className='text-sm font-medium'>
        <Trans>Skills</Trans>
      </h1>
      {scan ? <span className='text-sm text-muted-foreground tabular-nums'>{scan.skills.length}</span> : null}
      {scan ? <SkillFoldersPopover folders={scan.folders} home={scan.home} /> : null}
      <div className='flex-1' />
      <IconButton label={t`Refresh`} disabled={isScanning} onClick={() => void loadSkills()}>
        <RefreshCwIcon className={cn(isScanning && 'animate-spin')} />
      </IconButton>
      <Button size='sm' onClick={() => setInstallOpen(true)}>
        <LinkIcon data-icon='inline-start' />
        <Trans>Install from link</Trans>
      </Button>
    </PageHeader>
  )
}
