import { useHasTrafficLights } from '../utils'
import { AppMark } from './app-mark'

export const TitleRow = () => {
  const hasTrafficLights = useHasTrafficLights()

  return (
    <div data-tauri-drag-region='deep' className='flex h-11 shrink-0 items-center gap-1.5 px-2'>
      {/* The traffic lights start over the activity bar and end about 20px into the sidebar. */}
      {hasTrafficLights ? <span aria-hidden className='w-5 shrink-0' /> : null}
      <AppMark />
      <span className='truncate font-medium text-foreground'>Mood Code</span>
    </div>
  )
}
