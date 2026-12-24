import { RadioGroup as RadioGroupPrimitive } from 'radix-ui'
import { CheckIcon } from 'lucide-react'

type ThemeCardProps = { id: string; label: string; title: string; note?: string }

export const ThemeCard = ({ id, label, title, note }: ThemeCardProps) => (
  <RadioGroupPrimitive.Item
    value={id}
    title={title}
    className='group flex w-full flex-col items-stretch overflow-hidden rounded-sm border border-line text-left outline-none hover:border-line2 focus-visible:ring-2 focus-visible:ring-ring aria-checked:border-foreground'
  >
    {/* The preview takes the theme's own variables, whatever theme the app shows. */}
    <span data-theme={id} aria-hidden className='flex h-[86px] w-full'>
      <span className='flex w-[40%] flex-col gap-2 border-r border-line bg-rail p-2.5'>
        {[0, 1, 2].map((row) => (
          <span key={row} className='flex items-center gap-1.5'>
            <span
              className={
                row === 0
                  ? 'size-1.5 rounded-full border border-signal'
                  : row === 1
                    ? 'size-1.5 rounded-full bg-foreground'
                    : 'size-1.5 rounded-full border border-foreground'
              }
            />
            <span className='h-0.5 flex-1 bg-muted-foreground' />
          </span>
        ))}
      </span>
      <span className='flex flex-1 flex-col gap-1.5 bg-background p-2.5'>
        <span className='h-0.5 w-4/5 bg-foreground' />
        <span className='h-0.5 w-3/5 bg-muted-foreground' />
        <span className='h-0.5 w-2/3 bg-muted-foreground' />
        <span className='mt-auto flex items-center gap-1.5 border-t border-line pt-1.5'>
          <span className='size-1 rounded-full bg-signal' />
          <span className='h-0.5 w-1/3 bg-muted-foreground' />
        </span>
      </span>
    </span>
    <span className='flex h-7 items-center justify-between gap-1.5 border-t border-line bg-background px-2 text-[12.5px] text-fg2 group-aria-checked:text-foreground'>
      <span className='truncate'>{label}</span>
      <CheckIcon aria-hidden className='hidden size-3.5 shrink-0 group-aria-checked:block' />
    </span>
    {note === undefined ? null : (
      <span className='truncate bg-background px-2 pb-1.5 text-[11.5px] text-muted-foreground'>{note}</span>
    )}
  </RadioGroupPrimitive.Item>
)
