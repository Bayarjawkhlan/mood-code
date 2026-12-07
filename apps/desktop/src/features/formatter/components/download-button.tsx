import { Trans, useLingui } from '@lingui/react/macro'
import { DownloadIcon } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Progress } from '@/components/ui/progress'
import type { FormatterTool } from '@/lib/ipc'

import { FORMATTERS } from '../constants'
import { useFormatter } from '../store'
import { downloadFormatter, formatSize } from '../utils'

type DownloadButtonProps = {
  tool: FormatterTool
  size: number
  buttonSize?: 'xs' | 'sm'
  onInstalled?: () => void
}

export const DownloadButton = ({ tool, size, buttonSize = 'sm', onInstalled }: DownloadButtonProps) => {
  const { t } = useLingui()
  const download = useFormatter((state) => state.downloads[tool])
  const { name } = FORMATTERS[tool]

  const handleClick = async () => {
    const status = await downloadFormatter(tool)
    if (status) onInstalled?.()
  }

  if (download?.status === 'downloading') {
    const done = download.progress?.downloaded ?? 0
    const total = download.progress?.total ?? size
    const doneSize = formatSize(done)
    const totalSize = formatSize(total)
    return (
      <div className="flex w-44 flex-col gap-1 text-[11px] text-muted-foreground">
        <span className="tabular-nums">
          <Trans>
            Downloading · {doneSize} of {totalSize}
          </Trans>
        </span>
        <Progress value={(done / total) * 100} aria-label={t`Downloading ${name}`} />
      </div>
    )
  }

  return (
    <Button variant="outline" size={buttonSize} onClick={() => void handleClick()}>
      <DownloadIcon data-icon="inline-start" />
      {download?.status === 'failed' ? t`Try again` : t`Install ${name}`} ({formatSize(size)})
    </Button>
  )
}
