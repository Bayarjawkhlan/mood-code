import type { ReactNode } from 'react'
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'

type IssuesNoticeProps = { title: string; description?: string; children?: ReactNode }

export const IssuesNotice = ({ title, description, children }: IssuesNoticeProps) => (
  <Empty className='flex-1'>
    <EmptyHeader>
      <EmptyTitle>{title}</EmptyTitle>
      {description ? <EmptyDescription>{description}</EmptyDescription> : null}
    </EmptyHeader>
    {children ? <EmptyContent>{children}</EmptyContent> : null}
  </Empty>
)
