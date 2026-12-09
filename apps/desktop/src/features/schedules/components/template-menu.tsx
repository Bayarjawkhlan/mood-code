import { Trans, useLingui } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useTranslate } from '@/lib/i18n'
import { LayoutTemplateIcon } from 'lucide-react'
import { SCHEDULE_TEMPLATES } from '../constants'
import type { ScheduleTemplate } from '../types'
import { repeatLabel } from '../utils'

type TemplateMenuProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onPick: (template: ScheduleTemplate) => void
}

export const TemplateMenu = ({ open, onOpenChange, onPick }: TemplateMenuProps) => {
  const { t } = useLingui()
  const translate = useTranslate()

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Button type='button' variant='outline' size='sm'>
          <LayoutTemplateIcon />
          <Trans>Use template</Trans>
        </Button>
      </PopoverTrigger>
      <PopoverContent align='end' className='max-h-[70vh] w-96 overflow-y-auto p-1.5'>
        <ul aria-label={t`Templates`} className='flex flex-col gap-1'>
          {SCHEDULE_TEMPLATES.map((template) => (
            <li key={template.id}>
              <button
                type='button'
                onClick={() => onPick(template)}
                className='flex w-full flex-col gap-0.5 rounded-md border bg-card px-3 py-2 text-left hover:bg-accent/50 focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none'
              >
                <span className='text-[10px] font-medium tracking-wider text-muted-foreground uppercase'>
                  {translate(template.category)}
                </span>
                <span className='text-[13px] font-medium'>{translate(template.name)}</span>
                <span className='text-xs text-muted-foreground'>{translate(template.description)}</span>
                <span className='text-[11px] text-muted-foreground/80'>{repeatLabel(template.repeat)}</span>
              </button>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  )
}
