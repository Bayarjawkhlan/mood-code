import type { ReactNode } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { Ring } from '@/components/ring'
import type { RingState } from '@/components/ring'
import { LazyShot, Screenshot } from '@/components/screenshot'
import { downloadsFor } from '@/lib/releases'
import type { ShotId } from '@/lib/shots'
import { RELEASES_URL, REPO_URL } from '@/lib/site'
import { useLatestRelease } from '@/lib/use-latest-release'
import { ChevronDownIcon, DownloadIcon, FeatherIcon, KeyRoundIcon, LockIcon, UserXIcon } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

const SectionHead = ({ id, label, title, lede }: { id: string; label: string; title: ReactNode; lede?: ReactNode }) => (
  <div className='max-w-[42rem]'>
    <p className='label'>{label}</p>
    <h2 id={id} className='mt-4 heading'>
      {title}
    </h2>
    {lede ? <p className='mt-4 lede'>{lede}</p> : null}
  </div>
)

const HeroActions = () => {
  const state = useLatestRelease()
  const mac = state.kind === 'ready' ? downloadsFor(state.release, 'macos') : []
  const appleSilicon = mac.find((item) => item.label === 'Apple silicon')?.url
  const content = (
    <>
      <DownloadIcon className='size-4' aria-hidden='true' />
      Download for macOS
    </>
  )

  return (
    <div className='flex flex-col gap-2 sm:flex-row sm:items-center'>
      {appleSilicon ? (
        <a href={appleSilicon} className='btn-ink'>
          {content}
        </a>
      ) : (
        <Link to='/download' className='btn-ink'>
          {content}
        </Link>
      )}
      <Link to='/download' className='btn-line'>
        Windows and Linux
      </Link>
      <a href={REPO_URL} className='btn-ghost'>
        Source on GitHub
      </a>
    </div>
  )
}

const Hero = () => (
  <section aria-labelledby='hero-title' className='pt-16 pb-20 sm:pt-24 sm:pb-28'>
    <div className='wrap'>
      <p className='flex items-center gap-2 label'>
        <Ring state='working' className='size-3.5' />
        Open source · macOS · Windows · Linux
      </p>
      <h1 id='hero-title' className='mt-6 display'>
        <span className='block'>Run the agents.</span>
        <span className='block'>Read the code.</span>
        <span className='block text-muted-foreground'>One window.</span>
      </h1>
      <p className='mt-6 max-w-[36rem] lede'>
        Claude Code, Codex, OpenCode, Gemini CLI and a dozen more, next to a code editor and a terminal in one small
        Tauri window, with a phone app to steer it. No account, no relay, no telemetry.
      </p>
      <div className='mt-8'>
        <HeroActions />
      </div>
      <p className='mt-6 font-mono text-[12px] text-dim'>Free · uses the agent plans you already have</p>
      <Screenshot id='hero' priority className='mt-12 sm:mt-14' />
    </div>
  </section>
)

const RINGS: ReadonlyArray<{ state: RingState; title: string; body: string }> = [
  { state: 'working', title: 'Working', body: 'The arc turns while the agent runs.' },
  { state: 'needsYou', title: 'Needs you', body: 'An approval or a question waits.' },
  { state: 'doneUnread', title: 'Done, unread', body: 'Finished. The reply is yours to read.' },
  { state: 'failed', title: 'Failed', body: 'Stopped on an error.' },
  { state: 'subThread', title: 'Sub-thread', body: 'One agent handed work to another.' }
]

const MoodRing = () => (
  <section id='ring' aria-labelledby='ring-title' className='section'>
    <div className='wrap'>
      <SectionHead
        id='ring-title'
        label='The mood ring'
        title='Every thread wears its state.'
        lede='Glance at the rail, a tab or your phone and you know which agent needs you, which is busy and which has finished. Same ring in every theme.'
      />
      <ul className='mt-12 grid grid-cols-2 border-t sm:grid-cols-3 lg:grid-cols-5 lg:border-t-0'>
        {RINGS.map((item) => (
          <li key={item.state} className='border-b px-0 py-6 sm:px-5 lg:border-b-0 lg:border-l lg:last:border-r'>
            <Ring state={item.state} className='size-6' />
            <h3 className='mt-5 text-[14px] font-semibold text-foreground'>{item.title}</h3>
            <p className='mt-2 max-w-[16rem] pr-4 text-[13px] leading-relaxed text-muted-foreground'>{item.body}</p>
          </li>
        ))}
      </ul>
    </div>
  </section>
)

const HIGHLIGHTS: ReadonlyArray<{
  shot: ShotId
  label: string
  title: string
  body: string
  points: ReadonlyArray<string>
}> = [
  {
    shot: 'tab-threads',
    label: 'Threads',
    title: 'Agents side by side.',
    body: 'Run Claude Code on one task and Codex on another, each in its own split and, if you like, its own git worktree.',
    points: ['Approvals and questions show inline', 'Four access levels, from Supervised to Full access']
  },
  {
    shot: 'inbox',
    label: 'Inbox',
    title: 'See who needs you.',
    body: 'Every thread in every project, sorted into Needs you, Working and Done, unread. Allow a command right from its row.',
    points: ['The same mood ring on the rail, tabs and phone', 'Replies you have not read stay marked']
  },
  {
    shot: 'tab-editor',
    label: 'Editor, Git and terminal',
    title: 'Read the code in the same window.',
    body: 'Check what the agent changed in a diff tab, run the tests in a terminal below and commit without switching apps.',
    points: [
      'CodeMirror tabs with ⌘P and ⌘F',
      'Branches, pull requests and checks',
      'One-click language servers and formatters'
    ]
  },
  {
    shot: 'tab-schedules',
    label: 'Automations',
    title: 'Work that runs while you sleep.',
    body: 'Give an agent instructions, a folder and a repeat. It runs on time, on this computer or another, and keeps every run in its history.',
    points: ['Run now or pause any time', 'Its own agent and access level']
  }
]

const RUNS = [
  'Claude Code',
  'Codex',
  'OpenCode',
  'Gemini CLI',
  'Muse Code',
  'Cursor',
  'Qwen Code',
  'MiniMax',
  'Grok',
  'Kiro',
  'Kimi',
  'Cline',
  'Pi',
  'Ollama',
  'your own ACP agent'
]

const Features = () => (
  <section id='features' aria-labelledby='features-title' className='section'>
    <div className='wrap'>
      <SectionHead
        id='features-title'
        label='Features'
        title='What it does best.'
        lede='A few highlights. Everything ships today and needs no account.'
      />
      <ol className='mt-12'>
        {HIGHLIGHTS.map((item, index) => (
          <li
            key={item.shot}
            className={`grid items-center gap-8 border-t py-12 lg:gap-14 lg:py-16 ${index % 2 === 1 ? 'lg:grid-cols-[740px_1fr]' : 'lg:grid-cols-[1fr_740px]'}`}
          >
            <div className={index % 2 === 1 ? 'lg:order-last' : undefined}>
              <p className='flex gap-4 label'>
                <span className='text-dim'>{String(index + 1).padStart(2, '0')}</span>
                {item.label}
              </p>
              <h3 className='mt-4 text-[24px] leading-tight font-semibold tracking-[-0.02em] text-foreground'>
                {item.title}
              </h3>
              <p className='mt-3 max-w-[28rem] text-[14px] leading-relaxed text-muted-foreground'>{item.body}</p>
              <ul className='mt-6 max-w-[28rem] border-t'>
                {item.points.map((point) => (
                  <li key={point} className='border-b py-2.5 text-[13px] text-foreground'>
                    {point}
                  </li>
                ))}
              </ul>
            </div>
            <LazyShot id={item.shot} />
          </li>
        ))}
      </ol>
      <div className='border-y py-5'>
        <h3 className='label'>Runs</h3>
        <p className='mt-3 font-mono text-[12px] leading-relaxed text-muted-foreground'>{RUNS.join(' · ')}</p>
      </div>
    </div>
  </section>
)

const PHONE_ROWS = [
  { verb: 'Read', what: 'Every thread, live, with its tool calls' },
  { verb: 'Answer', what: 'Approvals and the agent’s questions' },
  { verb: 'Steer', what: 'Automations, new prompts and terminals' }
]

const Phone = () => (
  <section id='phone' aria-labelledby='phone-title' className='section'>
    <div className='wrap grid items-center gap-14 lg:grid-cols-[1fr_auto] lg:gap-20'>
      <div>
        <SectionHead
          id='phone-title'
          label='Phone'
          title='Say yes from your phone.'
          lede='Turn on the remote in Settings → Devices and scan a QR code. Your phone then talks to your computer directly, over your network or Tailscale, encrypted end to end. No relay server sits in between.'
        />
        <dl className='mt-8 grid max-w-[32rem] grid-cols-[6rem_1fr] gap-y-2.5 text-[13px]'>
          {PHONE_ROWS.map((row) => (
            <div key={row.verb} className='contents'>
              <dt className='text-muted-foreground'>{row.verb}</dt>
              <dd className='text-foreground'>{row.what}</dd>
            </div>
          ))}
        </dl>
        <p className='mt-8 font-mono text-[12px] text-dim'>
          iOS and Android · not in the stores yet ·{' '}
          <Link to='/mobile' className='text-muted-foreground underline underline-offset-4 hover:text-foreground'>
            about the phone app
          </Link>
        </p>
      </div>
      <LazyShot id='phone-section' className='flex justify-center' />
    </div>
  </section>
)

const PRIVACY: ReadonlyArray<{ icon: LucideIcon; title: string; body: string }> = [
  {
    icon: UserXIcon,
    title: 'No account, no analytics',
    body: 'Nothing to sign up for. No telemetry, crash reports or usage data leave your computer.'
  },
  {
    icon: LockIcon,
    title: 'No relay for the phone',
    body: 'The remote is off until you turn it on. It pairs by QR and connects directly, encrypted.'
  },
  {
    icon: KeyRoundIcon,
    title: 'Keys in the keychain',
    body: 'A provider key stays in the system keychain, out of any settings file you might share.'
  },
  {
    icon: FeatherIcon,
    title: 'A small Tauri app',
    body: 'It uses the system webview instead of shipping its own copy of Chromium.'
  }
]

const Privacy = () => (
  <section id='privacy' aria-labelledby='privacy-title' className='section'>
    <div className='wrap'>
      <SectionHead id='privacy-title' label='Your machine stays yours' title='Nothing phones home.' />
      <ul className='mt-12 grid gap-8 sm:grid-cols-2 lg:grid-cols-4 lg:gap-6'>
        {PRIVACY.map(({ icon: Icon, title, body }) => (
          <li key={title} className='border-t border-t-[#56534c] pt-5'>
            <Icon className='size-4 text-muted-foreground' strokeWidth={1.5} aria-hidden='true' />
            <h3 className='mt-4 text-[14px] font-semibold text-foreground'>{title}</h3>
            <p className='mt-2 text-[13px] leading-relaxed text-muted-foreground'>{body}</p>
          </li>
        ))}
      </ul>
      <p className='mt-10 text-[13px] text-muted-foreground'>
        What it stores and which services it contacts:{' '}
        <Link to='/privacy' className='text-link'>
          the privacy policy
        </Link>
        .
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
    a: 'Claude Code, Codex, OpenCode, Gemini CLI and Muse Code, plus Cursor, Qwen Code, MiniMax, Grok, Kiro, Kimi, Cline, Pi and any custom ACP agent. Each runs as its own official command line tool.'
  },
  {
    q: 'Can an agent change files without asking?',
    a: 'Only if you let it. Each thread has an access level: Supervised asks before commands and file changes, Full access asks for nothing.'
  },
  {
    q: 'Does my code leave my computer?',
    a: 'Only through the agent CLIs you run, to the provider you chose. Mood Code has no server of its own.'
  },
  {
    q: 'How does the phone connect?',
    a: 'Turn on the remote in Settings → Devices and scan a QR code. The phone talks to your computer directly, over your network or Tailscale, encrypted end to end.'
  },
  {
    q: 'Can I bring my VS Code theme?',
    a: 'Yes. Nineteen themes are built in, and you can import any VS Code theme from Open VSX, a file or a link.'
  },
  {
    q: 'How do I see what my agents cost?',
    a: 'The usage dashboard reads the CLIs’ own logs on your computer and shows cost, tokens and limits. Cost is an estimate at API prices.'
  }
]

const Faq = () => (
  <section id='faq' aria-labelledby='faq-title' className='section'>
    <div className='wrap grid gap-12 lg:grid-cols-[1fr_2fr] lg:gap-14'>
      <div>
        <p className='label'>FAQ</p>
        <h2 id='faq-title' className='mt-4 heading'>
          <span className='lg:block'>Questions,</span> <span className='lg:block'>answered.</span>
        </h2>
        <p className='mt-4 text-[14px] text-muted-foreground'>
          Something missing?{' '}
          <a href={`${REPO_URL}/issues`} className='text-link'>
            Ask in an issue on GitHub.
          </a>
        </p>
      </div>
      <div className='border-t'>
        {FAQ.map((item, index) => (
          <details key={item.q} open={index === 0} className='group border-b'>
            <summary className='flex min-h-14 cursor-pointer list-none items-center gap-5 py-3 text-[14px] font-medium text-foreground [&::-webkit-details-marker]:hidden'>
              <span className='w-7 shrink-0 font-mono text-[11px] text-dim'>Q{String(index + 1).padStart(2, '0')}</span>
              <span className='flex-1'>{item.q}</span>
              <ChevronDownIcon
                className='size-3.5 shrink-0 text-dim transition-[rotate] duration-200 group-open:rotate-180'
                aria-hidden='true'
              />
            </summary>
            <p className='max-w-[38rem] pb-5 pl-12 text-[13px] leading-relaxed text-muted-foreground'>{item.a}</p>
          </details>
        ))}
      </div>
    </div>
  </section>
)

const BUILDS = [
  { platform: 'macOS, Apple silicon', file: 'Mood.Code_<version>_aarch64.dmg' },
  { platform: 'macOS, Intel', file: 'Mood.Code_<version>_x64.dmg' },
  { platform: 'Windows x64', file: 'Mood.Code_<version>_x64-setup.exe or .msi' },
  { platform: 'Linux x64', file: '.AppImage, .deb or .rpm' }
]

const NOTES = [
  'The macOS builds aren’t signed yet: right-click the app and choose Open the first time.',
  'The Windows builds aren’t signed either, so SmartScreen warns on the first run.',
  'Linux builds need glibc 2.39 or later (Ubuntu 24.04 and newer).'
]

const Download = () => (
  <section id='download' aria-labelledby='download-title' className='section'>
    <div className='wrap grid gap-12 lg:grid-cols-[2fr_3fr] lg:gap-14'>
      <div>
        <SectionHead
          id='download-title'
          label='Download'
          title='Get the latest build.'
          lede='Every release is on GitHub. Once installed, the app updates itself from Settings → About.'
        />
        <div className='mt-8 flex flex-wrap gap-2'>
          <a href={`${RELEASES_URL}/latest`} className='btn-ink'>
            <DownloadIcon className='size-4' aria-hidden='true' />
            Latest release
          </a>
          <Link to='/download' className='btn-ghost'>
            Pick a file
          </Link>
        </div>
      </div>
      <div className='min-w-0'>
        <table className='w-full border-collapse text-left'>
          <thead>
            <tr className='border-b'>
              <th scope='col' className='w-[40%] py-3 pr-4 label'>
                Platform
              </th>
              <th scope='col' className='py-3 label'>
                File
              </th>
            </tr>
          </thead>
          <tbody>
            {BUILDS.map((build) => (
              <tr key={build.platform} className='border-b'>
                <th scope='row' className='py-3.5 pr-4 text-[13px] font-medium text-foreground'>
                  {build.platform}
                </th>
                <td className='py-3.5 font-mono text-[11px] [overflow-wrap:anywhere] text-muted-foreground'>
                  {build.file}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <ul className='mt-6 flex list-disc flex-col gap-1.5 pl-4 text-[12px] text-muted-foreground marker:text-dim'>
          {NOTES.map((note) => (
            <li key={note}>{note}</li>
          ))}
        </ul>
      </div>
    </div>
  </section>
)

const Home = () => (
  <>
    <Hero />
    <MoodRing />
    <Features />
    <Phone />
    <Privacy />
    <Faq />
    <Download />
  </>
)

export const Route = createFileRoute('/')({ component: Home })
