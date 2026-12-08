import { createFileRoute } from '@tanstack/react-router'

// The IDE window's URL; the root route renders its layout, so this route has no component.
export const Route = createFileRoute('/ide')({})
