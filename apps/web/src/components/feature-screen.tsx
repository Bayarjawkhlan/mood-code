import type { CSSProperties, ReactNode } from 'react'

export type Callout = { label: string; side: 'left' | 'right'; y: number; reach?: number }

export type Keys = { keys: ReadonlyArray<string>; caption: string }

const Callouts = ({ callouts }: { callouts: ReadonlyArray<Callout> }) => (
  <ul className='mt-6 flex flex-wrap justify-center gap-2 xl:contents'>
    {callouts.map((callout) => (
      <li
        key={callout.label}
        className='callout'
        data-side={callout.side}
        style={{ '--y': `${callout.y}%`, '--in': `${callout.reach ?? 2.5}rem` } as CSSProperties}
      >
        <span className='inline-flex min-h-10 glass items-center rounded-full px-4 text-sm font-medium text-white backdrop-blur-md'>
          {callout.label}
        </span>
        <span aria-hidden='true' className='callout-line' />
      </li>
    ))}
  </ul>
)

const KeyPair = ({ keys }: { keys: Keys }) => (
  <figure className='mt-8 flex flex-col items-center gap-3 xl:absolute xl:right-[calc(100%+3rem)] xl:bottom-0 xl:mt-0'>
    <div className='flex gap-2' aria-hidden='true'>
      {keys.keys.map((key) => (
        <kbd key={key} className='keycap'>
          {key}
        </kbd>
      ))}
    </div>
    <figcaption className='text-sm text-muted-foreground'>
      <span className='sr-only'>{keys.keys.join(' ')}: </span>
      {keys.caption}
    </figcaption>
  </figure>
)

export const FeatureScreen = ({
  id,
  claim,
  lede,
  children,
  callouts = [],
  keys,
  extra,
  className = 'screen',
  innerClassName,
  stageClassName = 'feature-stage'
}: {
  id: string
  claim: ReactNode
  lede: ReactNode
  children: ReactNode
  callouts?: ReadonlyArray<Callout>
  keys?: Keys
  extra?: ReactNode
  className?: string
  innerClassName?: string
  stageClassName?: string
}) => (
  <section id={id} aria-labelledby={`${id}-claim`} className={`${className} scroll-mt-4 overflow-x-clip`}>
    <div className={`wrap flex flex-col items-center text-center ${innerClassName ?? ''}`}>
      <h2 id={`${id}-claim`} className='max-w-4xl claim'>
        {claim}
      </h2>
      <p className='mt-5 max-w-2xl lede'>{lede}</p>
      {extra}
      <div className={`relative mt-10 sm:mt-14 ${stageClassName}`}>
        <div className='shot-ground'>{children}</div>
        {callouts.length > 0 ? <Callouts callouts={callouts} /> : null}
        {keys ? <KeyPair keys={keys} /> : null}
      </div>
    </div>
  </section>
)
