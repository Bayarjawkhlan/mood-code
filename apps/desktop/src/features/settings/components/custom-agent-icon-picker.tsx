import { Trans, useLingui } from '@lingui/react/macro'
import { useRef } from 'react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { CUSTOM_AGENT_ICONS } from '@/features/models/constants'
import { errorMessage, resizeIcon } from '@/features/models/utils'
import { CustomAgentIcon } from '@/features/threads/components/agent-logo'
import { cn } from '@/lib/utils'
import { UploadIcon } from 'lucide-react'

type CustomAgentIconPickerProps = { value: string; onChange: (icon: string) => void }

export const CustomAgentIconPicker = ({ value, onChange }: CustomAgentIconPickerProps) => {
  const { t } = useLingui()
  const fileRef = useRef<HTMLInputElement>(null)

  const handleUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    try {
      onChange(await resizeIcon(file))
    } catch (error) {
      toast.error(t`Could not read that image`, { description: errorMessage(error) })
    }
  }

  return (
    <div role='radiogroup' aria-label={t`Icon`} className='flex flex-wrap items-center gap-1.5'>
      {CUSTOM_AGENT_ICONS.map((option) => (
        <button
          key={option}
          type='button'
          role='radio'
          aria-checked={value === option}
          aria-label={option}
          onClick={() => onChange(option)}
          className={cn(
            'flex size-8 items-center justify-center rounded-md border focus-ring hover:bg-muted/60',
            value === option && 'border-foreground/40 bg-muted'
          )}
        >
          <CustomAgentIcon icon={option} label={option} className='size-4' />
        </button>
      ))}
      {value.startsWith('data:') ? (
        <span className='flex size-8 items-center justify-center rounded-md border border-foreground/40 bg-muted'>
          <CustomAgentIcon icon={value} label={t`Uploaded icon`} className='size-5' />
        </span>
      ) : null}
      <Button type='button' variant='outline' size='sm' onClick={() => fileRef.current?.click()}>
        <UploadIcon data-icon='inline-start' />
        <Trans>Upload…</Trans>
      </Button>
      <input
        ref={fileRef}
        type='file'
        accept='image/png,image/jpeg,image/webp,image/gif'
        className='hidden'
        onChange={(event) => void handleUpload(event)}
      />
    </div>
  )
}
