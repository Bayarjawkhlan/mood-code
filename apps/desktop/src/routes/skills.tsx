import { useLingui } from '@lingui/react/macro'
import { createFileRoute } from '@tanstack/react-router'
import { ComingSoonPage } from '@/features/shell/components/coming-soon-page'
import { SparklesIcon } from 'lucide-react'

export const Route = createFileRoute('/skills')({ component: Page })

function Page() {
  const { t } = useLingui()

  return (
    <ComingSoonPage
      title={t`Skills`}
      icon={SparklesIcon}
      description={t`See, install and remove the skills your agents can use, in one place.`}
    />
  )
}
