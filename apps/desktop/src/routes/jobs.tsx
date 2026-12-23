import { createFileRoute } from '@tanstack/react-router'

export const Route = createFileRoute('/jobs')({ component: Page })

function Page() {
  return null
}
