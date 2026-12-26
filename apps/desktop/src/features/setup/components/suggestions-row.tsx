import { Trans, useLingui } from '@lingui/react/macro'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Label } from '@/components/ui/label'
import { SuggestionProviderSelect } from '@/features/code-suggestions/components/provider-select'
import { SetupEditor } from '@/features/code-suggestions/components/setup-editor'
import { PROVIDERS } from '@/features/code-suggestions/constants'
import { ServiceRow } from '@/features/connections/components/service-row'
import { useSettings } from '@/features/settings/store'
import { useTranslate } from '@/lib/i18n'
import { SparklesIcon } from 'lucide-react'

const ABOUT_ID = 'setup-suggestions-about'

export const SuggestionsRow = () => {
  const { t } = useLingui()
  const translate = useTranslate()
  const provider = useSettings((state) => state.codeSuggestionProvider)

  const [isOpen, setIsOpen] = useState(false)

  return (
    <ServiceRow
      mark={<SparklesIcon className='size-4' />}
      name={t`AI suggestions`}
      badge={provider === null ? null : translate(PROVIDERS[provider].name)}
      lines={[
        t`An AI model writes the next piece of code in gray at the cursor, and Tab takes it. You bring your own key.`
      ]}
      uses={[]}
      actions={
        <Button size='sm' variant='outline' aria-expanded={isOpen} onClick={() => setIsOpen(!isOpen)}>
          {isOpen ? <Trans>Close</Trans> : provider === null ? <Trans>Set up</Trans> : <Trans>Change</Trans>}
        </Button>
      }
    >
      {isOpen ? (
        <div className='flex flex-col gap-4'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <Label htmlFor='setup-suggestions-provider' className='text-[13px]'>
              <Trans>Provider</Trans>
            </Label>
            <SuggestionProviderSelect id='setup-suggestions-provider' describedBy={ABOUT_ID} />
          </div>
          <span id='setup-suggestions-form-label' className='sr-only'>
            <Trans>Key and model</Trans>
          </span>
          <SetupEditor id='setup-suggestions-form' describedBy={ABOUT_ID} />
          <p id={ABOUT_ID} hidden={provider === null} className='text-xs leading-5 text-pretty text-muted-foreground'>
            <Trans>
              Each provider keeps its own key and model. Keys are stored on this computer and are never part of exported
              settings.
            </Trans>
          </p>
        </div>
      ) : null}
    </ServiceRow>
  )
}
