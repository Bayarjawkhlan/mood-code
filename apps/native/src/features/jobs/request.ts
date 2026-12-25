import { refreshJobs } from '@/connection/sync'
import { tellFailure as tell } from '@/features/looks/tell-failure'

export const tellFailure = (title: string, error: unknown) => tell(title, error, refreshJobs)
