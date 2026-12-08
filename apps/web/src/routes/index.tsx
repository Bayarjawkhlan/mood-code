import { Link, createFileRoute } from '@tanstack/react-router'
import { AGENTS, AgentLogo } from '@/components/agent-logo'
import { DownloadRow } from '@/components/download-row'
import { FeatureTabs } from '@/components/feature-tabs'
import { GithubMark } from '@/components/github-mark'
import { HeroApp } from '@/components/hero-app'
import { PhoneFrame } from '@/components/phone-frame'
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
  <section className='relative overflow-hidden pt-16 pb-16 md:pt-24 md:pb-20'>
    <div
      aria-hidden='true'
      className='pointer-events-none absolute inset-x-0 top-[38rem] h-[40rem] bg-[radial-gradient(40%_50%_at_25%_40%,rgb(255_107_44/0.45),transparent),radial-gradient(40%_50%_at_75%_50%,rgb(59_130_255/0.45),transparent),radial-gradient(30%_30%_at_50%_80%,rgb(184_245_61/0.2),transparent)] blur-3xl md:top-[30rem]'
    />
    <div className='relative wrap flex flex-col items-center text-center'>
      <p className='flex enter items-center gap-2 rounded-full border border-white/15 px-3 py-1 text-sm text-muted-foreground'>
        <span className='rounded-full bg-orange px-2 py-0.5 text-[11px] font-semibold text-black'>Free</span>
        Open source desktop app for macOS, Windows and Linux
      </p>
      <h1
        className='mt-7 max-w-6xl enter text-5xl leading-[1.02] font-semibold tracking-[-0.045em] text-balance sm:text-6xl lg:text-[5.25rem]'
        style={{ animationDelay: '60ms' }}
      >
        Your coding agents, editor and terminal in <span className='text-orange'>one window</span>
      </h1>
      <p
        className='mt-6 max-w-2xl enter text-lg text-pretty text-muted-foreground sm:text-xl'
        style={{ animationDelay: '120ms' }}
      >
        Run Claude Code, Codex, OpenCode and Gemini CLI threads side by side, read the code they change, and keep a
        terminal below. With your own plans, no account.
      </p>
      <div className='mt-9 w-full enter sm:w-auto' style={{ animationDelay: '180ms' }}>
        <DownloadRow />
      </div>
    </div>
    <div className='relative wrap mt-14 enter md:mt-20' style={{ animationDelay: '260ms' }}>
      <div
        role='img'
        aria-label='Mood Code with four agent threads on the left, a Claude Code thread that added rate limiting to an invoices API in the middle, and the Git tab with two changed files on the right'
      >
        <HeroApp />
      </div>
    </div>
  </section>
)

const AgentStrip = () => {
  const row = (hidden: boolean) => (
    <ul
      className={`flex shrink-0 items-center gap-16 pr-16 ${hidden ? 'motion-reduce:hidden' : 'motion-reduce:w-full motion-reduce:flex-wrap motion-reduce:justify-center motion-reduce:gap-x-10 motion-reduce:gap-y-6 motion-reduce:px-5'}`}
      aria-hidden={hidden ? 'true' : undefined}
    >
      {AGENTS.map((agent) => (
        <li key={agent.id} className='flex items-center gap-3 text-2xl font-semibold tracking-tight whitespace-nowrap'>
          <AgentLogo agent={agent.id} className='size-7' />
          {agent.label}
        </li>
      ))}
    </ul>
  )
  return (
    <section aria-labelledby='agents-heading' className='border-y border-white/10 py-10'>
      <h2 id='agents-heading' className='wrap text-center text-sm text-muted-foreground'>
        Runs the agent CLIs you already use, signed in with your own plan
      </h2>
      <div className='mt-8 overflow-hidden [mask-image:linear-gradient(90deg,transparent,#000_12%,#000_88%,transparent)] motion-reduce:[mask-image:none]'>
        <div className='flex w-max marquee motion-reduce:w-full'>
          {row(false)}
          {row(true)}
          {row(true)}
          {row(true)}
        </div>
      </div>
    </section>
  )
}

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

const LEVELS = [
  { name: 'Supervised', body: 'Asks before commands and file changes', color: 'bg-lime text-black' },
  { name: 'Auto-accept edits', body: 'Approves edits, asks before other actions', color: 'bg-[#e2f53d] text-black' },
  { name: 'Auto', body: 'Supported agents approve routine actions; others still ask', color: 'bg-orange text-black' },
  { name: 'Full access', body: 'Allows commands and edits without prompts', color: 'bg-red text-black' }
]

const Safety = () => (
  <section id='safety' className='scroll-mt-16 py-24 md:py-32'>
    <div className='wrap'>
      <SectionHeading
        eyebrow='Safe by default'
        tone='text-lime'
        title='Four access levels, and no server of our own'
        body='Pick how much an agent may do on its own for each thread. Your code, prompts and threads stay on your computer.'
      />
      <div className='mt-14 grid gap-4 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]'>
        <ol className='flex flex-col gap-2 rounded-3xl border border-white/12 bg-surface p-3'>
          {LEVELS.map((level, index) => (
            <li key={level.name} className='flex items-center gap-4 rounded-2xl p-3 sm:p-4'>
              <span
                className={`flex size-10 shrink-0 items-center justify-center rounded-full font-mono text-sm font-bold ${level.color}`}
              >
                {index + 1}
              </span>
              <div>
                <p className='text-lg font-semibold text-white'>{level.name}</p>
                <p className='text-sm text-muted-foreground'>{level.body}</p>
              </div>
            </li>
          ))}
        </ol>
        <ul className='grid gap-4 sm:grid-cols-2'>
          {SAFETY.map(({ icon: Icon, title, body, tone }) => (
            <li key={title} className='rounded-3xl border border-white/12 bg-surface p-6'>
              <Icon className={`size-6 ${tone}`} strokeWidth={1.75} aria-hidden='true' />
              <h3 className='mt-5 text-lg font-semibold text-white'>{title}</h3>
              <p className='mt-2 text-sm text-muted-foreground'>{body}</p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  </section>
)

const PHONE_STEPS = [
  { icon: QrCodeIcon, text: 'Pair once by QR code, after an Allow with matching fingerprints' },
  { icon: LockIcon, text: 'Direct and encrypted over your network or Tailscale' },
  { icon: CheckIcon, text: 'Send prompts, stop turns and answer approvals' }
]

const PHONE_THREADS = [
  { agent: 'claude', title: 'Rate limit the invoices API', meta: 'Working', tone: 'text-lime' },
  { agent: 'codex', title: 'Fix half-cent rounding', meta: 'Needs input', tone: 'text-orange' },
  { agent: 'gemini', title: 'Document the payments endpoints', meta: 'Done', tone: 'text-muted-foreground' },
  { agent: 'opencode', title: 'Plan the webhook retries', meta: 'Done', tone: 'text-muted-foreground' }
] as const

const Phone = () => (
  <section id='phone' className='relative overflow-hidden border-t border-white/10 bg-blue py-24 text-black md:py-32'>
    <div className='wrap grid items-center gap-14 lg:grid-cols-[minmax(0,1fr)_auto] lg:gap-24'>
      <div>
        <p className='mb-4 font-mono text-sm font-medium text-black/80'>Phone app</p>
        <h2 className='h-section text-black'>Your threads in your pocket</h2>
        <p className='mt-5 max-w-xl text-lg text-pretty text-black/85'>
          The phone app for iPhone and Android drives the desktop app while you are away from your desk. It is coming to
          the App Store and Google Play.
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
        <Link to='/mobile' className='mt-10 btn h-12 bg-black px-6 text-[15px] text-white hover:bg-black/80'>
          Read about the phone app
        </Link>
      </div>
      <div
        className='mx-auto'
        role='img'
        aria-label='The phone app listing four threads, one working and one waiting for an answer'
      >
        <PhoneFrame className='rotate-0'>
          <div className='px-4 pt-2 pb-3'>
            <p className='text-2xl font-semibold tracking-tight'>Threads</p>
            <p className='text-[11px] text-muted-foreground'>MacBook Pro · connected</p>
          </div>
          <div className='flex flex-col gap-2 px-3'>
            {PHONE_THREADS.map((thread) => (
              <div key={thread.title} className='rounded-2xl bg-white/[0.06] p-3'>
                <p className='flex items-center gap-2 text-[11px] text-muted-foreground'>
                  <AgentLogo agent={thread.agent} />
                  ledger-api
                  <span className={`ml-auto ${thread.tone}`}>{thread.meta}</span>
                </p>
                <p className='mt-1 truncate text-[13px] font-medium'>{thread.title}</p>
              </div>
            ))}
          </div>
          <div className='mt-auto px-3 pb-4'>
            <div className='flex h-11 items-center justify-center rounded-2xl bg-orange text-[13px] font-semibold text-black'>
              New thread
            </div>
          </div>
        </PhoneFrame>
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
  some: { icon: MinusIcon, label: 'Some', className: 'bg-white/10 text-white' },
  no: { icon: XIcon, label: 'No', className: 'bg-transparent text-white/40 border border-white/15' }
}

const MarkCell = ({ mark }: { mark: Mark }) => {
  const { icon: Icon, label, className } = MARKS[mark]
  return (
    <td className='px-1 py-4 text-center sm:px-3'>
      <span className={`inline-flex size-7 items-center justify-center rounded-full ${className}`}>
        <Icon className='size-4' strokeWidth={2.5} aria-hidden='true' />
        <span className='sr-only'>{label}</span>
      </span>
    </td>
  )
}

const Comparison = () => (
  <section id='compare' className='py-24 md:py-32'>
    <div className='wrap'>
      <SectionHeading
        eyebrow='Compare'
        tone='text-orange'
        title='Mood Code next to IDEs and wrappers'
        body='An IDE with an agent panel keeps one agent. A wrapper keeps the agents but sends you elsewhere to read the code. Mood Code keeps both.'
      />
      <div className='relative mt-14 overflow-x-auto rounded-3xl border border-white/12'>
        <table className='w-full border-collapse text-left'>
          <thead>
            <tr className='border-b border-white/12'>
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
                <th scope='row' className='px-4 py-4 text-sm font-normal text-white sm:px-6 sm:text-[15px]'>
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
  <section id='faq' className='scroll-mt-16 border-t border-white/10 py-24 md:py-32'>
    <div className='wrap grid gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] lg:gap-20'>
      <div>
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
      <div className='border-t border-white/12'>
        {FAQ.map((item) => (
          <details key={item.q} className='group border-b border-white/12'>
            <summary className='flex min-h-16 cursor-pointer list-none items-center justify-between gap-6 py-4 text-lg font-medium text-white [&::-webkit-details-marker]:hidden'>
              {item.q}
              <span
                aria-hidden='true'
                className='flex size-8 shrink-0 items-center justify-center rounded-full border border-white/20 text-xl leading-none transition-transform duration-200 group-open:rotate-45 group-open:border-orange group-open:bg-orange group-open:text-black'
              >
                +
              </span>
            </summary>
            <p className='faq-body max-w-2xl pb-6 text-muted-foreground'>{item.a}</p>
          </details>
        ))}
      </div>
    </div>
  </section>
)

const FinalCta = () => (
  <section className='relative overflow-hidden border-t border-white/10 py-28 md:py-40'>
    <div
      aria-hidden='true'
      className='pointer-events-none absolute inset-0 bg-[radial-gradient(35%_60%_at_20%_100%,rgb(255_107_44/0.5),transparent),radial-gradient(35%_60%_at_80%_100%,rgb(59_130_255/0.5),transparent)] blur-2xl'
    />
    <div className='relative wrap flex flex-col items-center text-center'>
      <h2 className='max-w-4xl text-5xl leading-[1.02] font-semibold tracking-[-0.045em] text-balance sm:text-6xl lg:text-7xl'>
        Download Mood Code
      </h2>
      <p className='mt-5 max-w-xl text-lg text-muted-foreground'>
        Free and open source. No account. Bring the agent CLIs you already pay for.
      </p>
      <div className='mt-10 w-full sm:w-auto'>
        <DownloadRow />
      </div>
      <a href={REPO_URL} className='mt-4 inline-flex min-h-11 items-center gap-2 text-sm text-white hover:text-orange'>
        <GithubMark className='size-4' />
        Read the source on GitHub
      </a>
    </div>
  </section>
)

const Home = () => (
  <>
    <Hero />
    <AgentStrip />
    <section id='features' className='scroll-mt-16 overflow-x-clip py-24 md:py-32'>
      <div className='wrap'>
        <SectionHeading
          eyebrow='Features'
          tone='text-orange'
          title='Threads, editor, terminal and Git in one place'
          body='The parts of a coding day with agents that usually take three apps.'
        />
        <div className='mt-12'>
          <FeatureTabs />
        </div>
      </div>
    </section>
    <Safety />
    <Phone />
    <Comparison />
    <Faq />
    <FinalCta />
  </>
)

export const Route = createFileRoute('/')({ component: Home })
