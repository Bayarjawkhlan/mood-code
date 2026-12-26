import { Plural, Trans } from '@lingui/react/macro'
import { Button } from '@/components/ui/button'
import { Spinner } from '@/components/ui/spinner'
import { usePlugins } from '@/features/plugins/store'
import { languageState } from '../languages'
import { useSetup } from '../store'
import { installLanguages } from '../utils'

export const LanguagesProgress = () => {
  const installing = useSetup((state) => state.installing)
  const catalog = usePlugins((state) => state.catalog)
  const installed = usePlugins((state) => state.installed)
  const statuses = usePlugins((state) => state.statuses)
  const downloads = usePlugins((state) => state.downloads)

  const failed = (catalog ?? []).flatMap((plugin) => {
    if (plugin.category !== 'language') return []
    const state = languageState(plugin, { installed, statuses, downloads, installing })
    return state.kind === 'failed' ? [{ id: plugin.id, name: plugin.name, message: state.message }] : []
  })
  return (
    <div className='flex flex-col gap-2 text-[12.5px] leading-5 empty:hidden'>
      {installing.length > 0 ? (
        <p role='status' className='flex items-center gap-2 text-muted-foreground'>
          <Spinner className='size-3' />
          <span>
            <Plural
              value={installing.length}
              one='# language is being installed. It goes on when you leave the setup.'
              other='# languages are being installed. This goes on when you leave the setup.'
            />
          </span>
        </p>
      ) : null}
      {failed.map(({ id, name, message }) => (
        <div key={id} role='alert' className='flex items-center gap-4'>
          <p className='min-w-0 flex-1 wrap-anywhere text-destructive select-text'>
            <Trans>
              {name} could not be installed: {message}
            </Trans>
          </p>
          <Button variant='outline' size='sm' onClick={() => void installLanguages([id])}>
            <Trans>Try again</Trans>
          </Button>
        </div>
      ))}
    </div>
  )
}
