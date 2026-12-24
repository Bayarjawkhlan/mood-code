import '@/styles/globals.css'
import { I18nProvider } from '@lingui/react'
import { createRoot } from 'react-dom/client'
import { StrictMode } from 'react'
import { VoicePill } from '@/features/voice/components/voice-pill'
import { i18n } from '@/lib/i18n'

const root = document.getElementById('root')
if (!root) throw new Error('Missing #root element')

createRoot(root).render(
  <StrictMode>
    <I18nProvider i18n={i18n}>
      <VoicePill />
    </I18nProvider>
  </StrictMode>
)
