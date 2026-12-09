import { Trans } from '@lingui/react/macro'
import { useNavigate } from '@tanstack/react-router'
import { Button } from '@/components/ui/button'
import { PAGES } from '@/features/shell/constants'
import { openPage } from '@/features/shell/utils'
import { useTranslate } from '@/lib/i18n'
import { ArrowRightIcon } from 'lucide-react'
import type { PAGE_LINKS } from '../constants'
import { useSettingsDialog } from '../store'

export const PageLinkCard = ({ link }: { link: (typeof PAGE_LINKS)[number] }) => {
  const navigate = useNavigate()
  const translate = useTranslate()
  const close = useSettingsDialog((state) => state.close)

  const handleOpen = () => {
    close()
    openPage(link.page, navigate)
  }

  const page = PAGES.find((item) => item.id === link.page)
  const pageName = page ? translate(page.label) : ''
  return (
    <section className='flex flex-col gap-3'>
      <h2 className='px-4 text-sm font-medium text-foreground'>{translate(link.label)}</h2>
      <div className='flex items-center gap-4 rounded-lg border bg-card px-4 py-3'>
        <p className='min-w-0 flex-1 text-xs text-muted-foreground'>{translate(link.description)}</p>
        <Button size='sm' variant='secondary' onClick={handleOpen}>
          <Trans>Open {pageName}</Trans>
          <ArrowRightIcon data-icon='inline-end' />
        </Button>
      </div>
    </section>
  )
}
