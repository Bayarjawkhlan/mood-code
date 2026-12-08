import { useLingui } from '@lingui/react/macro'
import { Skeleton } from '@/components/ui/skeleton'

export const DashboardSkeleton = () => {
  const { t } = useLingui()

  return (
    <div role='status' aria-label={t`Reading the agents’ logs…`} className='flex flex-col gap-6'>
      <div className='flex flex-col gap-2'>
        <Skeleton className='h-3 w-24' />
        <Skeleton className='h-10 w-56' />
        <Skeleton className='h-3 w-40' />
      </div>
      <div className='flex flex-col gap-2'>
        <Skeleton className='h-5 w-full' />
        <Skeleton className='h-5 w-full' />
      </div>
      <Skeleton className='h-[260px] w-full rounded-lg' />
      <div className='grid grid-cols-2 gap-4'>
        <Skeleton className='h-44 rounded-lg' />
        <Skeleton className='h-44 rounded-lg' />
      </div>
      <Skeleton className='h-64 w-full rounded-lg' />
    </div>
  )
}
