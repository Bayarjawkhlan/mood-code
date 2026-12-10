import { useState } from 'react'
import type { CSSProperties } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { AGENTS, AgentLogo } from '@/components/agent-logo'
import { Closing } from '@/components/closing'
import { CtaActions, SiteClaim } from '@/components/cta'
import { FeatureScreen } from '@/components/feature-screen'
import type { Callout, Keys } from '@/components/feature-screen'
import { GithubMark } from '@/components/github-mark'
import { HeroGround } from '@/components/hero-ground'
import { LazyShot, Screenshot } from '@/components/screenshot'
import { WhenNear } from '@/components/when-near'
import type { ShotId } from '@/lib/shots'
import { REPO_URL } from '@/lib/site'
import {
  CheckIcon,
  KeyRoundIcon,
  LockIcon,
  MinusIcon,
  PauseIcon,
  PlayIcon,
  PlusIcon,
  QrCodeIcon,
  ShieldCheckIcon,
  UserXIcon,
  XIcon
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

const WINDOW_SIZES = '(min-width: 840px) 740px, calc(100vw - 52px)'

const Hero = () => {
  const [running, setRunning] = useState(false)
  const [paused, setPaused] = useState(false)

  return (
    <section className='relative overflow-hidden pt-32 pb-16 sm:pt-40 sm:pb-24'>
      <HeroGround paused={paused} onRunningChange={setRunning} />
      <div className='relative z-[1] wrap flex flex-col items-center text-center'>
        <h1 className='enter claim-hero'>
          <SiteClaim now />
        </h1>
        <p className='mt-6 max-w-2xl enter lede' style={{ animationDelay: '80ms' }}>
          Run agent threads side by side, read the code they change, and keep a terminal below. Free and open source,
          with your own plans and no account.
        </p>
        <div className='mt-9 w-full enter' style={{ animationDelay: '160ms' }}>
          <CtaActions />
        </div>
        <div className='shot-ground mt-12 w-full max-w-[77.5rem] enter-media sm:mt-16'>
          <div className='glass-frame'>
            <Screenshot id='hero' priority />
          </div>
        </div>
        {running ? (
          <button
            type='button'
            aria-label={paused ? 'Play the background animation' : 'Pause the background animation'}
            onClick={() => setPaused(!paused)}
            className='absolute right-0 -bottom-12 flex size-11 glass items-center justify-center rounded-full text-white sm:-bottom-16'
          >
            {paused ? (
              <PlayIcon className='size-4' aria-hidden='true' />
            ) : (
              <PauseIcon className='size-4' aria-hidden='true' />
            )}
          </button>
        ) : null}
      </div>
    </section>
  )
}

const WindowShot = ({ id }: { id: ShotId }) => (
  <div className='glass-frame'>
    <LazyShot id={id} sizes={WINDOW_SIZES} />
  </div>
)

const AgentTiles = () => (
  <ul aria-label='Agents it runs' className='mt-8 flex flex-wrap justify-center gap-x-5 gap-y-4'>
    {AGENTS.map((agent) => (
      <li key={agent.id} className='flex w-20 flex-col items-center gap-2 text-xs text-muted-foreground'>
        <span className='flex size-14 glass items-center justify-center rounded-[18px]'>
          <AgentLogo agent={agent.id} className='size-6' />
        </span>
        {agent.label}
      </li>
    ))}
  </ul>
)

const FEATURES: ReadonlyArray<{
  id: string
  claim: [string, string, string]
  lede: string
  shot: ShotId
  callouts: ReadonlyArray<Callout>
  keys?: Keys
}> = [
  {
    id: 'editor',
    claim: ['Read the diff,', 'run the ', 'tests'],
    lede: 'CodeMirror tabs with ⌘P, diff tabs and format on save. Below it, a terminal that suggests commands from your own history.',
    shot: 'tab-editor',
    callouts: [
      { label: 'Commit & push', side: 'left', y: 34 },
      { label: 'Diff tabs', side: 'right', y: 9 },
      { label: 'Terminal', side: 'right', y: 62 }
    ],
    keys: { keys: ['⌘', 'P'], caption: 'Open a file in a tab' }
  },
  {
    id: 'git',
    claim: ['From commit', 'to ', 'merged'],
    lede: 'A generated commit message, Commit & push, and Create PR from the Git tab. Review, check and merge pull requests in place.',
    shot: 'tab-git',
    callouts: [
      { label: 'Merge in place', side: 'right', y: 22 },
      { label: 'Checks', side: 'left', y: 85 }
    ]
  }
]

const LATER: typeof FEATURES = [
  {
    id: 'schedules',
    claim: ['Agents that keep', 'a ', 'timetable'],
    lede: 'Give an agent instructions, a folder and a repeat. Each run lands in the schedule’s History, and the Inbox lists it only when it needs you.',
    shot: 'tab-schedules',
    callouts: [
      { label: 'Folder and repeat', side: 'right', y: 34 },
      { label: 'Instructions', side: 'right', y: 62 }
    ]
  },
  {
    id: 'usage',
    claim: ['What every agent', 'really ', 'costs'],
    lede: 'Cost and tokens, read from the CLIs’ own logs on this computer, from the past 24 hours to 90 days, by provider, model or day.',
    shot: 'tab-usage',
    callouts: [
      { label: '24 hours to 90 days', side: 'left', y: 21, reach: 4.5 },
      { label: 'By provider', side: 'right', y: 58 }
    ]
  },
  {
    id: 'environments',
    claim: ['Another computer,', 'right ', 'here'],
    lede: 'Pair a second computer running Mood Code, or reach it over SSH. Its threads, files and terminals open here.',
    shot: 'tab-environments',
    callouts: [{ label: 'A paired computer', side: 'right', y: 46 }]
  }
]

const Claim = ({ parts }: { parts: [string, string, string] }) => (
  <>
    <span className='sm:block'>{parts[0]} </span>
    <span className='sm:block'>
      {parts[1]}
      <span className='accent'>{parts[2]}</span>
    </span>
  </>
)

const Features = ({ list }: { list: typeof FEATURES }) =>
  list.map((feature) => (
    <FeatureScreen
      key={feature.id}
      id={feature.id}
      claim={<Claim parts={feature.claim} />}
      lede={feature.lede}
      callouts={feature.callouts}
      keys={feature.keys}
    >
      <WindowShot id={feature.shot} />
    </FeatureScreen>
  ))

const INBOX_STACK: ReadonlyArray<ShotId> = ['inbox-thread-1', 'inbox-thread-2', 'inbox-thread-3']

const Inbox = () => (
  <FeatureScreen
    id='inbox'
    className='inbox-moment screen'
    innerClassName='inbox-pin'
    claim={<Claim parts={['Every thread that needs you,', 'in one ', 'Inbox']} />}
    lede='Needs you, Working and Done, unread, across every project and environment. Approve a command from its row; a reply stays unread until you open it.'
    callouts={[
      { label: 'Needs you', side: 'left', y: 26 },
      { label: 'Working', side: 'left', y: 47 },
      { label: 'Done, unread', side: 'left', y: 68 }
    ]}
  >
    <div className='glass-frame'>
      <WhenNear placeholder={<div className='shot-window aspect-[740/463] bg-surface' />} className='relative'>
        <div aria-hidden='true' className='pointer-events-none absolute inset-0'>
          {INBOX_STACK.map((id, index) => (
            <div key={id} className='inbox-card absolute inset-0' style={{ '--i': index } as CSSProperties}>
              <Screenshot id={id} sizes={WINDOW_SIZES} className='size-full' />
            </div>
          ))}
        </div>
        <div className='inbox-final'>
          <Screenshot id='inbox' sizes={WINDOW_SIZES} />
        </div>
      </WhenNear>
    </div>
  </FeatureScreen>
)

const PhoneFeature = () => (
  <FeatureScreen
    id='phone-remote'
    claim={<Claim parts={['Answer an approval', 'from your ', 'phone']} />}
    lede='A paired phone lists your threads, sends prompts and answers approvals while the desktop window is hidden.'
    callouts={[
      { label: 'Allow once', side: 'left', y: 70, reach: 3.5 },
      { label: 'Deny', side: 'right', y: 76, reach: 8 }
    ]}
    stageClassName='w-[260px] max-sm:w-[220px]'
  >
    <LazyShot id='tab-phone' className='flex justify-center' frameClassName='max-sm:w-[220px]' />
  </FeatureScreen>
)

const SAFETY: ReadonlyArray<{ icon: LucideIcon; title: string; body: string; tone: string }> = [
  {
    icon: UserXIcon,
    title: 'An app with no account or analytics',
    body: 'Nothing to sign up for. No telemetry, crash reports or usage data leave your computer.',
    tone: 'text-lime'
  },
  {
    icon: LockIcon,
    title: 'No relay server for the phone app',
    body: 'The phone remote is off until you turn it on. It pairs by QR code and connects directly, encrypted.',
    tone: 'text-blue'
  },
  {
    icon: KeyRoundIcon,
    title: 'API keys in the keychain',
    body: 'A key you add for a provider stays in the system keychain, out of any settings file you might share.',
    tone: 'text-orange'
  },
  {
    icon: ShieldCheckIcon,
    title: 'A small Tauri app',
    body: 'It uses the system webview instead of shipping its own copy of Chromium.',
    tone: 'text-white'
  }
]

const Safety = () => (
  <section id='safety' aria-labelledby='safety-claim' className='screen scroll-mt-4'>
    <div className='wrap flex flex-col items-center text-center'>
      <h2 id='safety-claim' className='max-w-4xl claim'>
        <span className='sm:block'>
          <span className='accent'>Four</span> access levels
        </span>{' '}
        <span className='sm:block'>for every agent thread</span>
      </h2>
      <p className='mt-5 max-w-2xl lede'>
        Pick how much an agent may do on its own in each thread. Your code, prompts and threads stay on your computer.
      </p>
      <div className='shot-ground mt-12 w-full max-w-[47.5rem] sm:mt-14'>
        <WindowShot id='safety' />
      </div>
      <ul className='mt-14 grid w-full gap-4 text-left sm:grid-cols-2 lg:grid-cols-4'>
        {SAFETY.map(({ icon: Icon, title, body, tone }) => (
          <li key={title} className='glass-card'>
            <span className='flex size-11 glass items-center justify-center rounded-full'>
              <Icon className={`size-5 ${tone}`} strokeWidth={1.75} aria-hidden='true' />
            </span>
            <h3 className='mt-4 text-[17px] leading-snug font-semibold tracking-[-0.01em] text-white'>{title}</h3>
            <p className='mt-2 text-sm text-muted-foreground'>{body}</p>
          </li>
        ))}
      </ul>
    </div>
  </section>
)

const PHONE_STEPS = [
  { icon: QrCodeIcon, text: 'Pair once by QR code, after an Allow with matching fingerprints' },
  { icon: LockIcon, text: 'Direct and encrypted over your network or Tailscale' },
  { icon: CheckIcon, text: 'Send prompts, stop turns and answer approvals' }
]

const Phone = () => (
  <section id='phone' aria-labelledby='phone-claim' className='screen overflow-hidden'>
    <div className='wrap grid items-center gap-14 lg:grid-cols-12 lg:gap-x-6'>
      <div className='relative isolate flex justify-center lg:col-span-5'>
        <div
          aria-hidden='true'
          className='absolute inset-0 -z-10 bg-[radial-gradient(50%_50%_at_50%_50%,rgb(59_130_255/0.35),transparent)] blur-2xl'
        />
        <LazyShot id='phone-section' className='phone-rise' frameClassName='max-sm:w-[220px]' />
      </div>
      <div className='min-w-0 lg:col-span-7 lg:pl-10'>
        <h2 id='phone-claim' className='claim'>
          <span className='sm:block'>Your threads,</span>{' '}
          <span className='sm:block'>
            always in <span className='accent'>reach</span>
          </span>
        </h2>
        <p className='mt-5 max-w-xl lede'>
          The phone app for iPhone and Android drives the desktop app while you are away from your desk, with its Inbox
          and Schedules. It is coming to the App Store and Google Play.
        </p>
        <ul className='mt-8 flex flex-col gap-3'>
          {PHONE_STEPS.map(({ icon: Icon, text }) => (
            <li key={text} className='flex glass items-center gap-4 rounded-[22px] p-3 pr-5 text-[15px] text-white'>
              <span className='flex size-11 shrink-0 glass items-center justify-center rounded-full text-blue'>
                <Icon className='size-5' aria-hidden='true' />
              </span>
              {text}
            </li>
          ))}
        </ul>
        <Link to='/mobile' className='mt-8 btn-secondary btn-lg'>
          Read about the phone app
        </Link>
      </div>
    </div>
  </section>
)

type Mark = 'yes' | 'some' | 'no'

const COMPARISON: ReadonlyArray<{ row: string; ours: Mark; ides: Mark; wrappers: Mark }> = [
  { row: 'Runs Claude Code, Codex, OpenCode and Gemini CLI', ours: 'yes', ides: 'some', wrappers: 'yes' },
  { row: 'Uses your own CLI plans and limits', ours: 'yes', ides: 'some', wrappers: 'yes' },
  { row: 'Several agent threads side by side', ours: 'yes', ides: 'some', wrappers: 'yes' },
  { row: 'Code editor with diff tabs and format on save', ours: 'yes', ides: 'yes', wrappers: 'no' },
  { row: 'Terminal with suggestions from your history', ours: 'yes', ides: 'some', wrappers: 'some' },
  { row: 'Pull requests: review, checks and merge', ours: 'yes', ides: 'some', wrappers: 'some' },
  { row: 'Phone remote with no relay server', ours: 'yes', ides: 'no', wrappers: 'some' },
  { row: 'No account and no analytics', ours: 'yes', ides: 'some', wrappers: 'some' }
]

const MARKS: Record<Mark, { icon: LucideIcon; label: string; className: string }> = {
  yes: { icon: CheckIcon, label: 'Yes', className: 'bg-lime text-black' },
  some: { icon: MinusIcon, label: 'Some', className: 'glass text-white' },
  no: { icon: XIcon, label: 'No', className: 'border border-white/15 text-white/60' }
}

const MarkCell = ({ mark }: { mark: Mark }) => {
  const { icon: Icon, label, className } = MARKS[mark]
  return (
    <td className='px-1 py-1.5 text-center align-middle sm:px-3 sm:py-2'>
      <span className={`mx-auto flex size-7 items-center justify-center rounded-full ${className}`}>
        <Icon className='size-4' strokeWidth={2.5} aria-hidden='true' />
        <span className='sr-only'>{label}</span>
      </span>
    </td>
  )
}

const Comparison = () => (
  <section id='compare' aria-labelledby='compare-claim' className='screen scroll-mt-4'>
    <div className='wrap flex flex-col items-center text-center'>
      <h2 id='compare-claim' className='max-w-4xl claim'>
        <span className='sm:block'>Mood Code next to IDEs</span>{' '}
        <span className='sm:block'>
          and agent <span className='accent'>wrappers</span>
        </span>
      </h2>
      <p className='mt-5 max-w-2xl lede'>
        An IDE with an agent panel keeps one agent. A wrapper keeps the agents but sends you elsewhere to read the code.
        Mood Code keeps both.
      </p>
      <div className='mt-12 grid w-full items-center gap-10 text-left sm:mt-14 lg:grid-cols-12 lg:gap-x-8'>
        <div className='min-w-0 lg:col-span-7'>
          <div className='glass overflow-x-auto rounded-[26px] p-2 sm:p-3'>
            <table className='w-full border-collapse text-left'>
              <thead>
                <tr>
                  <th scope='col' className='px-3 py-3 sm:px-4'>
                    <span className='sr-only'>Feature</span>
                  </th>
                  <th scope='col' className='px-1 py-3 text-center sm:px-2'>
                    <span
                      data-selected=''
                      className='inline-flex min-h-8 glass items-center rounded-full px-2.5 text-xs font-semibold whitespace-nowrap text-white sm:px-3 sm:text-sm'
                    >
                      Mood Code
                    </span>
                  </th>
                  <th
                    scope='col'
                    className='px-1 py-3 text-center text-xs font-medium text-muted-foreground sm:px-2 sm:text-sm'
                  >
                    IDEs<span className='hidden sm:inline'> with an agent</span>
                  </th>
                  <th
                    scope='col'
                    className='px-1 py-3 text-center text-xs font-medium text-muted-foreground sm:px-2 sm:text-sm'
                  >
                    <span className='sm:hidden'>Wrappers</span>
                    <span className='hidden sm:inline'>Agent wrappers</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {COMPARISON.map((item) => (
                  <tr key={item.row} className='border-t border-white/[0.08]'>
                    <th scope='row' className='px-3 py-2 text-sm font-normal text-white sm:px-4 sm:text-[15px]'>
                      {item.row}
                    </th>
                    <MarkCell mark={item.ours} />
                    <MarkCell mark={item.ides} />
                    <MarkCell mark={item.wrappers} />
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className='mt-4 text-sm text-muted-foreground'>
            “Some” means it depends on the product or needs an extension.
          </p>
        </div>
        <div className='shot-ground min-w-0 lg:col-span-5'>
          <div className='glass-frame'>
            <LazyShot id='compare' />
          </div>
        </div>
      </div>
    </div>
  </section>
)

const FAQ = [
  {
    q: 'Is Mood Code free?',
    a: 'Yes. It is free and open source, with no paid plan. You pay only for the agent plans you already have.'
  },
  {
    q: 'Do I need an account?',
    a: 'No. Mood Code has no account and no server. Sign in to each agent CLI once in a terminal and Mood Code picks it up.'
  },
  {
    q: 'Which agents does it run?',
    a: 'Claude Code, Codex, OpenCode, Gemini CLI and Muse Code. Each runs as its own official command line tool, with its own models and limits.'
  },
  {
    q: 'Which computers does it run on?',
    a: 'macOS on Apple silicon and Intel, Windows and Linux. The phone app for iPhone and Android is coming.'
  },
  {
    q: 'Can an agent change files without asking?',
    a: 'Only if you let it. Each thread has an access level: Supervised asks before commands and file changes, Full access asks for nothing.'
  },
  {
    q: 'Does my code leave my computer?',
    a: 'Only through the agent CLIs you run, to the provider you chose. Mood Code has no server of its own; the privacy policy lists what else it contacts, such as GitHub for updates.'
  },
  {
    q: 'How does the phone connect?',
    a: 'You turn on the remote in Settings → Devices and scan a QR code. The phone then talks to your computer directly over your network or Tailscale, encrypted end to end.'
  },
  {
    q: 'Can I bring my VS Code theme?',
    a: 'Yes. Eighteen themes are built in, and you can import any VS Code theme from Open VSX, a file or a link.'
  },
  {
    q: 'How do I see what my agents cost?',
    a: 'The usage dashboard reads the CLIs’ own logs on your computer and shows cost, tokens and limits. Cost is an estimate at API prices.'
  }
]

const Faq = () => (
  <section id='faq' aria-labelledby='faq-claim' className='screen scroll-mt-4'>
    <div className='wrap flex flex-col items-center text-center'>
      <h2 id='faq-claim' className='claim'>
        Questions, <span className='accent'>answered</span>
      </h2>
      <p className='mt-5 lede'>Something missing? Ask it in an issue on GitHub.</p>
      <a href={`${REPO_URL}/issues`} className='mt-7 btn-secondary btn-lg'>
        <GithubMark className='size-5' />
        Open a GitHub issue
      </a>
      <div className='mt-12 flex w-full max-w-3xl flex-col gap-3 text-left'>
        {FAQ.map((item) => (
          <details key={item.q} className='group glass rounded-[26px]'>
            <summary className='flex min-h-16 cursor-pointer list-none items-center gap-4 rounded-[26px] px-5 py-4 text-[17px] font-semibold tracking-[-0.01em] text-white sm:px-6 [&::-webkit-details-marker]:hidden'>
              <span
                aria-hidden='true'
                className='flex size-8 shrink-0 glass items-center justify-center rounded-full transition-[rotate] duration-200 group-open:rotate-45 group-open:text-orange'
              >
                <PlusIcon className='size-4' strokeWidth={2.25} />
              </span>
              {item.q}
            </summary>
            <p className='max-w-2xl pr-6 pb-6 pl-[4.25rem] text-muted-foreground sm:pl-[4.5rem]'>{item.a}</p>
          </details>
        ))}
      </div>
    </div>
  </section>
)

const Home = () => (
  <>
    <Hero />
    <div id='features' className='scroll-mt-4'>
      <FeatureScreen
        id='threads'
        claim={<Claim parts={['Your agents, working', 'in ', 'parallel']} />}
        lede='Open as many splits as fit, each with its own agent, model and access level. Approve a command from the card in the chat.'
        extra={<AgentTiles />}
        callouts={[
          { label: 'Approve from the card', side: 'left', y: 62 },
          { label: 'Its own agent and model', side: 'right', y: 87 }
        ]}
      >
        <WindowShot id='tab-threads' />
      </FeatureScreen>
      <Features list={FEATURES} />
      <Inbox />
      <Features list={LATER} />
      <PhoneFeature />
    </div>
    <Safety />
    <Phone />
    <Comparison />
    <Faq />
    <Closing />
  </>
)

export const Route = createFileRoute('/')({ component: Home })
