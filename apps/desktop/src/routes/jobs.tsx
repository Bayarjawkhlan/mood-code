import { createFileRoute } from '@tanstack/react-router'
import { JobsPage } from '@/features/jobs/components/jobs-page'

function Page() {
  return <JobsPage />
}

export const Route = createFileRoute('/jobs')({ component: Page })
