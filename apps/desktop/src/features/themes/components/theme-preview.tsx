/* oxlint-disable react/jsx-curly-brace-presence -- the braces keep code samples from reading as JSX comments or entities */
import { Trans } from '@lingui/react/macro'
import { cn } from '@/lib/utils'

type ThemePreviewProps = { themeId: string; className?: string }

const FILES = [
  { name: 'app.tsx', className: 'bg-sidebar-accent text-sidebar-accent-foreground' },
  { name: 'store.ts', className: 'text-git-modified' },
  { name: 'greet.ts', className: 'text-git-added' },
  { name: 'legacy.ts', className: 'text-git-deleted' },
  { name: '.env', className: 'text-git-ignored' }
] as const

const ANSI = [
  'black',
  'red',
  'green',
  'yellow',
  'blue',
  'magenta',
  'cyan',
  'white',
  'bright-black',
  'bright-red',
  'bright-green',
  'bright-yellow',
  'bright-blue',
  'bright-magenta',
  'bright-cyan',
  'bright-white'
] as const

const Keyword = ({ children }: { children: string }) => <span className='text-(--code-keyword)'>{children}</span>

const Punctuation = ({ children }: { children: string }) => (
  <span className='text-(--code-punctuation)'>{children}</span>
)

// Every value cascades from `data-theme`, so the preview shows that theme whatever the app shows.
export const ThemePreview = ({ themeId, className }: ThemePreviewProps) => (
  <div
    data-theme={themeId}
    aria-hidden
    className={cn(
      'flex flex-col overflow-hidden rounded-lg border bg-background text-[11px] text-foreground select-none',
      className
    )}
  >
    <div className='flex h-6 shrink-0 items-center gap-1 border-b bg-titlebar px-2'>
      <span className='size-2 rounded-full bg-(--ansi-red)' />
      <span className='size-2 rounded-full bg-(--ansi-yellow)' />
      <span className='size-2 rounded-full bg-(--ansi-green)' />
    </div>
    <div className='flex min-h-0 flex-1'>
      <div className='flex w-28 shrink-0 flex-col gap-0.5 border-r border-sidebar-border bg-sidebar p-1.5 text-sidebar-foreground'>
        <span className='px-1.5 text-[10px] text-muted-foreground uppercase'>src</span>
        {FILES.map((file) => (
          <span key={file.name} className={cn('truncate rounded px-1.5 py-0.5', file.className)}>
            {file.name}
          </span>
        ))}
        <span className='mt-auto rounded bg-muted px-1.5 py-0.5 text-muted-foreground'>
          <Trans>Hovered row</Trans>
        </span>
      </div>
      <div className='flex min-w-0 flex-1 flex-col'>
        <div className='grid grid-cols-[1.5rem_1fr] py-1.5 font-mono leading-5'>
          <span className='pr-2 text-right text-(--code-line-number)'>1</span>
          <span className='truncate text-(--code-comment) italic'>{'// Greets whoever opens the app'}</span>
          <span className='pr-2 text-right text-(--code-line-number)'>2</span>
          <span className='truncate'>
            <Keyword>import</Keyword> <Punctuation>{'{'}</Punctuation>{' '}
            <span className='text-(--code-variable)'>format</span> <Punctuation>{'}'}</Punctuation>{' '}
            <Keyword>from</Keyword> <span className='text-(--code-string)'>{"'./format'"}</span>
          </span>
          <span className='bg-(--code-line-highlight) pr-2 text-right text-(--code-line-number-active)'>3</span>
          <span className='truncate bg-(--code-line-highlight)'>
            <Keyword>export function</Keyword> <span className='text-(--code-function)'>greet</span>
            <Punctuation>(</Punctuation>
            <span className='text-(--code-variable)'>name</span>
            <Punctuation>:</Punctuation> <span className='text-(--code-type)'>string</span>
            <Punctuation>)</Punctuation> <Punctuation>{'{'}</Punctuation>
            <span className='ml-px inline-block h-3.5 w-0.5 translate-y-0.5 bg-(--code-cursor)' />
          </span>
          <span className='pr-2 text-right text-(--code-line-number)'>4</span>
          <span className='truncate'>
            {'  '}
            <Keyword>const</Keyword> <span className='text-(--code-variable)'>count</span>{' '}
            <span className='text-(--code-operator)'>=</span> <span className='text-(--code-number)'>42</span>
          </span>
          <span className='pr-2 text-right text-(--code-line-number)'>5</span>
          <span className='truncate'>
            {'  '}
            <Keyword>return</Keyword>{' '}
            <span className='bg-(--code-selection)'>
              <span className='text-(--code-support)'>format</span>
              <Punctuation>(</Punctuation>
              <span className='text-(--code-variable)'>name</span>
            </span>
            <Punctuation>,</Punctuation> <span className='text-(--code-variable)'>count</span>
            <Punctuation>)</Punctuation>
          </span>
          <span className='pr-2 text-right text-(--code-line-number)'>6</span>
          <span className='text-(--code-attribute)'>
            <Punctuation>{'}'}</Punctuation> <span className='text-(--code-comment)'>attribute</span>
          </span>
        </div>
        <div className='mx-2 flex flex-col gap-1.5 rounded-md border bg-card p-2 text-card-foreground'>
          <span>
            <Trans>Card text</Trans>
          </span>
          <span className='text-muted-foreground'>
            <Trans>Muted description text</Trans>
          </span>
          <div className='flex flex-wrap items-center gap-1.5'>
            <span className='rounded bg-primary px-1.5 py-0.5 text-primary-foreground'>
              <Trans>Primary</Trans>
            </span>
            <span className='rounded bg-secondary px-1.5 py-0.5 text-secondary-foreground'>
              <Trans>Secondary</Trans>
            </span>
            <span className='rounded bg-destructive/15 px-1.5 py-0.5 text-destructive'>
              <Trans>Delete</Trans>
            </span>
            <span className='rounded bg-accent px-1.5 py-0.5 text-accent-foreground'>
              <Trans>Accent</Trans>
            </span>
            <span className='rounded border border-input bg-(--input-background) px-1.5 py-0.5 text-muted-foreground ring-2 ring-ring'>
              <Trans>Focused input</Trans>
            </span>
          </div>
        </div>
        <div className='mt-auto flex flex-col gap-1 border-t p-2 font-mono'>
          <span>
            <span className='text-(--ansi-green)'>➜</span> <span className='text-(--ansi-cyan)'>mood-code</span>{' '}
            <span className='text-(--ansi-blue)'>git:(</span>
            <span className='text-(--ansi-red)'>main</span>
            <span className='text-(--ansi-blue)'>)</span> pnpm test
          </span>
          <div className='flex gap-0.5'>
            {ANSI.map((name) => (
              <span
                key={name}
                className='h-2.5 flex-1 rounded-[2px]'
                style={{ backgroundColor: `var(--ansi-${name})` }}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  </div>
)
