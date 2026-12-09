import { Trans, useLingui } from '@lingui/react/macro'
import { open } from '@tauri-apps/plugin-dialog'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useSettings } from '@/features/settings/store'

type WorktreeLocationInputProps = { id: string; describedBy: string }

export const WorktreeLocationInput = ({ id, describedBy }: WorktreeLocationInputProps) => {
  const { t } = useLingui()
  const location = useSettings((state) => state.worktreeLocation)
  const update = useSettings((state) => state.update)

  const handleChoose = async () => {
    try {
      const picked = await open({ directory: true, multiple: false, title: t`Choose the worktree folder` })
      if (typeof picked === 'string') update({ worktreeLocation: picked })
    } catch (error) {
      const reason = String(error)
      toast.error(t`Could not open the picker: ${reason}`)
    }
  }

  return (
    <div className='flex items-center gap-2'>
      <Input
        id={id}
        aria-describedby={describedBy}
        value={location}
        onChange={(event) => update({ worktreeLocation: event.target.value })}
        placeholder={t`Mood Code’s data folder`}
        spellCheck={false}
        autoComplete='off'
        className='w-56 font-mono md:text-[13px]'
      />
      <Button variant='outline' size='sm' className='text-[13px]' onClick={() => void handleChoose()}>
        <Trans>Choose…</Trans>
      </Button>
    </div>
  )
}
