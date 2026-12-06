import type { ActiveLocation } from '@/features/workspace/types'

import type { RIGHT_SIDEBAR_TABS } from './constants'

export type RightSidebarTabId = (typeof RIGHT_SIDEBAR_TABS)[number]['id']

export type RightSidebarTabProps = { location: ActiveLocation }
