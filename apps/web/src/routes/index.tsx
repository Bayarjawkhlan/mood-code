import { Link, createFileRoute } from '@tanstack/react-router'
import { AGENTS, AgentLogo } from '@/components/agent-logo'
import { AppWindow } from '@/components/app-window'
import { AccessDemo } from '@/components/demos/access-demo'
import { PhoneThreadsScreen } from '@/components/demos/phone-screens'
import { DownloadRow } from '@/components/download-row'
import { FeatureTabs } from '@/components/feature-tabs'
import { HeroApp } from '@/components/hero-app'
import { HeroGround } from '@/components/hero-ground'
import { InboxMoment } from '@/components/inbox-moment'
import { Screenshot } from '@/components/screenshot'
import { REPO_URL } from '@/lib/site'
import {
  CheckIcon,
  KeyRoundIcon,
  LockIcon,
  MinusIcon,
  QrCodeIcon,
  ShieldCheckIcon,
  UserXIcon,
  XIcon
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

const SectionHeading = ({
  eyebrow,
  title,
  body,
  tone
}: {
  eyebrow: string
  title: string
  body: string
  tone: string
}) => (
  <div className='max-w-3xl'>
    <p className={`mb-4 font-mono text-sm font-medium ${tone}`}>{eyebrow}</p>
    <h2 className='h-section'>{title}</h2>
    <p className='mt-5 max-w-2xl text-lg text-pretty text-muted-foreground'>{body}</p>
  </div>
)

const Hero = () => (
  <section
    className='hero relative flex flex-col overflow-hidden pt-16 md:min-h-svh lg:h-svh lg:min-h-[44rem] lg:pb-6'
    data-enter
  >
    <HeroGround />
    <div className='relative z-[1] wrap flex min-h-0 flex-1 flex-col items-center pt-12 text-center md:pt-16'>
      <div className='hero-text flex min-h-0 w-full flex-1 flex-col items-center'>
        <p className='enter text-sm text-muted-foreground'>
          <span className='font-semibold text-orange'>Free</span> and open source, for macOS, Windows and Linux
        </p>
        <h1
          className='mt-5 max-w-5xl enter text-[2.75rem] leading-[1.02] font-semibold tracking-[-0.045em] text-balance sm:text-6xl lg:text-[4.5rem]'
          style={{ animationDelay: '60ms' }}
        >
          Your coding agents, editor and terminal in <span className='text-orange'>one window</span>
        </h1>
        <p
          className='mt-5 max-w-2xl enter text-lg text-pretty text-muted-foreground'
          style={{ animationDelay: '120ms' }}
        >
          Run agent threads side by side, read the code they change, and keep a terminal below. With your own plans, no
          account.
        </p>
        <div className='mt-7 w-full enter sm:w-auto' style={{ animationDelay: '180ms' }}>
          <DownloadRow />
        </div>
        <ul
          aria-label='Agents it runs'
          className='mt-5 flex enter flex-wrap justify-center gap-x-6 gap-y-2 text-sm text-white'
          style={{ animationDelay: '240ms' }}
        >
          {AGENTS.map((agent) => (
            <li key={agent.id} className='flex items-center gap-2'>
              <AgentLogo agent={agent.id} className='size-4' />
              {agent.label}
            </li>
          ))}
        </ul>
        <div className='hero-frame mt-10 w-full flex-1 enter-media'>
          <Screenshot id='hero' priority standIn={<HeroApp />} />
        </div>
      </div>
    </div>
  </section>
)

const SAFETY: ReadonlyArray<{ icon: LucideIcon; title: string; body: string; tone: string }> = [
  {
    icon: UserXIcon,
    title: 'No account, no analytics',
    body: 'Nothing to sign up for. No telemetry, crash reports or usage data leave your computer.',
    tone: 'text-lime'
  },
  {
    icon: LockIcon,
    title: 'No relay server',
    body: 'The phone remote is off until you turn it on. It pairs by QR code and connects directly, encrypted.',
    tone: 'text-blue'
  },
  {
    icon: KeyRoundIcon,
    title: 'Secrets in the keychain',
    body: 'API keys you give a provider are kept in the system keychain, not in a settings file.',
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
  <section id='safety' className='screen scroll-mt-16'>
    <div className='wrap grid items-start gap-12 lg:grid-cols-12 lg:gap-x-6'>
      <div className='min-w-0 lg:col-span-5'>
        <SectionHeading
          eyebrow='Safe by default'
          tone='text-lime'
          title='Four access levels for every agent thread'
          body='Pick how much an agent may do on its own in each thread. Your code, prompts and threads stay on your computer.'
        />
        <ul className='mt-10 grid gap-x-8 gap-y-6 sm:grid-cols-2'>
          {SAFETY.map(({ icon: Icon, title, body, tone }) => (
            <li key={title}>
              <Icon className={`size-5 ${tone}`} strokeWidth={1.75} aria-hidden='true' />
              <h3 className='mt-3 text-xl font-semibold tracking-tight text-white'>{title}</h3>
              <p className='mt-1 text-sm text-muted-foreground'>{body}</p>
            </li>
          ))}
        </ul>
      </div>
      <div className='shot-ground min-w-0 lg:col-span-7'>
        <Screenshot
          id='safety'
          standIn={
            <AppWindow title='cors'>
              <div className='h-[400px] lg:h-full'>
                <AccessDemo />
              </div>
            </AppWindow>
          }
        />
      </div>
    </div>
  </section>
)

const PHONE_STEPS = [
  { icon: QrCodeIcon, text: 'Pair once by QR code, after an Allow with matching fingerprints' },
  { icon: LockIcon, text: 'Direct and encrypted over your network or Tailscale' },
  { icon: CheckIcon, text: 'Send prompts, stop turns and answer approvals' }
]

const Phone = () => (
  <section id='phone' data-scroll-moment='phone' className='relative screen overflow-hidden bg-blue text-black'>
    <div className='wrap grid items-center gap-14 lg:grid-cols-12 lg:gap-x-6'>
      <div className='min-w-0 lg:col-span-5'>
        <p className='mb-4 font-mono text-sm font-medium text-black'>Phone app</p>
        <h2 className='h-section text-black'>The phone app keeps your threads in reach</h2>
        <p className='mt-5 max-w-xl text-lg text-pretty text-black'>
          The phone app for iPhone and Android drives the desktop app while you are away from your desk, with its Inbox
          and Schedules. It is coming to the App Store and Google Play.
        </p>
        <ul className='mt-8 flex flex-col gap-4'>
          {PHONE_STEPS.map(({ icon: Icon, text }) => (
            <li key={text} className='flex items-center gap-3 text-base font-medium'>
              <span className='flex size-9 shrink-0 items-center justify-center rounded-full bg-black text-white'>
                <Icon className='size-4' aria-hidden='true' />
              </span>
              {text}
            </li>
          ))}
        </ul>
        <Link
          to='/mobile'
          className='mt-10 btn h-12 bg-black px-6 text-[15px] text-white hover:bg-black/80 focus-visible:outline-black'
        >
          Read about the phone app
        </Link>
      </div>
      <Screenshot
        id='phone-section'
        standIn={<PhoneThreadsScreen />}
        className='phone-rise flex justify-center lg:col-span-7'
      />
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
  some: { icon: MinusIcon, label: 'Some', className: 'bg-white/10 text-white' },
  no: { icon: XIcon, label: 'No', className: 'bg-transparent text-white/40 border border-white/15' }
}

const MarkCell = ({ mark }: { mark: Mark }) => {
  const { icon: Icon, label, className } = MARKS[mark]
  return (
    <td className='px-1 py-2 text-center sm:px-3'>
      <span className={`inline-flex size-7 items-center justify-center rounded-full ${className}`}>
        <Icon className='size-4' strokeWidth={2.5} aria-hidden='true' />
        <span className='sr-only'>{label}</span>
      </span>
    </td>
  )
}

const Comparison = () => (
  <section id='compare' className='screen'>
    <div className='wrap'>
      <SectionHeading
        eyebrow='Compare'
        tone='text-orange'
        title='Mood Code next to IDEs and wrappers'
        body='An IDE with an agent panel keeps one agent. A wrapper keeps the agents but sends you elsewhere to read the code. Mood Code keeps both. “Some” means it depends on the product or needs an extension.'
      />
      <div className='relative mt-10 overflow-x-auto rounded-3xl border border-white/12'>
        <table className='w-full border-collapse text-left'>
          <thead>
            <tr>
              <th scope='col' className='px-4 py-5 text-sm font-medium text-muted-foreground sm:px-6'>
                <span className='sr-only'>Feature</span>
              </th>
              <th
                scope='col'
                className='bg-orange/10 px-1 py-5 text-center text-xs font-semibold text-orange sm:px-3 sm:text-sm'
              >
                Mood Code
              </th>
              <th
                scope='col'
                className='px-1 py-5 text-center text-xs font-medium text-muted-foreground sm:px-3 sm:text-sm'
              >
                IDEs<span className='hidden sm:inline'> with an agent</span>
              </th>
              <th
                scope='col'
                className='px-1 py-5 text-center text-xs font-medium text-muted-foreground sm:px-3 sm:text-sm'
              >
                <span className='sm:hidden'>Wrappers</span>
                <span className='hidden sm:inline'>Agent wrappers</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {COMPARISON.map((item) => (
              <tr key={item.row} className='border-b border-white/[0.08] last:border-b-0'>
                <th scope='row' className='px-4 py-2 text-sm font-normal text-white sm:px-6 sm:text-[15px]'>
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
  <section id='faq' className='screen scroll-mt-16'>
    <div className='wrap grid gap-12 lg:grid-cols-12 lg:gap-x-6'>
      <div className='lg:col-span-5'>
        <p className='mb-4 font-mono text-sm font-medium text-blue'>FAQ</p>
        <h2 className='h-section'>Questions and answers</h2>
        <p className='mt-5 text-lg text-muted-foreground'>
          Something missing? Ask on{' '}
          <a href={`${REPO_URL}/issues`} className='text-link'>
            GitHub issues
          </a>
          .
        </p>
      </div>
      <div className='border-t border-white/12 lg:col-span-7'>
        {FAQ.map((item) => (
          <details key={item.q} className='group border-b border-white/12'>
            <summary className='flex min-h-16 cursor-pointer list-none items-center gap-4 py-4 text-lg font-medium text-white transition-colors hover:text-orange [&::-webkit-details-marker]:hidden'>
              <span
                aria-hidden='true'
                className='flex size-8 shrink-0 items-center justify-center rounded-full border border-white/20 text-xl leading-none transition-[rotate,background-color,border-color,color] duration-200 group-open:rotate-45 group-open:border-orange group-open:bg-orange group-open:text-black motion-reduce:transition-colors'
              >
                +
              </span>
              {item.q}
            </summary>
            <p className='max-w-2xl pb-6 pl-12 text-muted-foreground'>{item.a}</p>
          </details>
        ))}
      </div>
    </div>
  </section>
)

const Home = () => (
  <>
    <Hero />
    <section id='features' className='screen scroll-mt-16 overflow-x-clip'>
      <div className='wrap'>
        <FeatureTabs
          heading={
            <>
              <p className='mb-4 font-mono text-sm font-medium text-orange'>Features</p>
              <h2 className='h-section'>Everything in the Mood Code window</h2>
            </>
          }
        />
      </div>
    </section>
    <InboxMoment />
    <Safety />
    <Phone />
    <Comparison />
    <Faq />
  </>
)

export const Route = createFileRoute('/')({ component: Home })
