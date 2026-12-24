import { useLingui } from '@lingui/react/macro'
import { toast } from 'sonner'
import { Switch } from '@/components/ui/switch'
import { useSettings } from '@/features/settings/store'
import { ipc } from '@/lib/ipc'
import { loadVoiceModels, offeredVoiceModel, startVoiceDownload } from '../utils'

type DictateAnywhereSwitchProps = { id: string; describedBy: string }

export const DictateAnywhereSwitch = ({ id, describedBy }: DictateAnywhereSwitchProps) => {
  const { t } = useLingui()
  const isOn = useSettings((state) => state.voiceAnywhere)
  const update = useSettings((state) => state.update)

  // Asked for now, while the user looks at Mood Code. A question in the middle of the first dictation takes the focus.
  const prepare = async () => {
    try {
      const permissions = await ipc.permissionsList()
      if (permissions.some(({ id: name, status }) => name === 'microphone' && status === 'notAsked')) {
        await ipc.permissionRequest('microphone')
      }
      const { voiceModel } = useSettings.getState()
      const models = await loadVoiceModels()
      const isInstalled = models.some((model) => model.id === voiceModel && model.installed)
      if (!isInstalled) await startVoiceDownload(offeredVoiceModel())
    } catch (error) {
      toast.error(t`Could not set up dictate anywhere`, { description: String(error) })
    }
  }

  const handleChange = (checked: boolean) => {
    update({ voiceAnywhere: checked })
    if (checked) void prepare()
  }

  return <Switch id={id} aria-describedby={describedBy} checked={isOn} onCheckedChange={handleChange} />
}
