import { Trans } from '@lingui/react/macro'
import type { ReactNode } from 'react'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty'
import type { LucideIcon } from 'lucide-react'
import { PageHeader } from './page-header'

type ComingSoonPageProps = { title: string; icon: LucideIcon; description: string; children?: ReactNode }

export const ComingSoonPage = ({ title, icon: Icon, description, children }: ComingSoonPageProps) => (
  <div className='flex h-full min-w-0 flex-col'>
    <PageHeader>
      <h1 className='text-sm font-medium'>{title}</h1>
    </PageHeader>
    <Empty className='min-h-0 flex-1'>
      <EmptyHeader>
        <EmptyMedia variant='icon'>
          <Icon />
        </EmptyMedia>
        <EmptyTitle>
          <Trans>Coming soon</Trans>
        </EmptyTitle>
        <EmptyDescription>{description}</EmptyDescription>
      </EmptyHeader>
      {children ? <EmptyContent>{children}</EmptyContent> : null}
    </Empty>
  </div>
)
