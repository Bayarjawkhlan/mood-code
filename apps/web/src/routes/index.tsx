import type { ReactNode } from 'react'
import { Link, createFileRoute } from '@tanstack/react-router'
import { Ring } from '@/components/ring'
import type { RingState } from '@/components/ring'
import { LazyShot, Screenshot } from '@/components/screenshot'
import { downloadsFor } from '@/lib/releases'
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

type Feature = { title: string; body: string }

const FEATURE_GROUPS: ReadonlyArray<{ label: string; items: ReadonlyArray<Feature> }> = [
  {
    label: 'Agents',
    items: [
      {
        title: 'Many agents, one composer',
        body: 'Claude Code, Codex, OpenCode, Gemini CLI, Muse Code and every ACP agent. Ollama runs Claude Code on local models.'
      },
      {
        title: 'Threads in parallel',
        body: 'As many thread splits as fit side by side, each in its own git worktree if you like.'
      },
      {
        title: 'Four access levels',
        body: 'Supervised, Auto-accept edits, Auto and Full access. Approvals and questions show inline.'
      },
      {
        title: 'Inbox',
        body: 'Threads that need you, threads at work and replies you have not read, across every project.'
      },
      {
        title: 'Find sessions',
        body: 'Search the sessions Claude Code, Codex, OpenCode, Cursor and Gemini CLI kept on your computer, and import them as threads.'
      },
      {
        title: 'Automations',
        body: 'Agents that run on a timer, each run kept in its automation’s history.'
      },
      {
        title: 'Bots',
        body: 'A named agent with its own soul, memory and chat. It acts on a schedule or a GitHub event and hands code work to workers.'
      },
      { title: 'Memory', body: 'A Markdown vault your agents keep and you can browse, edit and undo.' },
      {
        title: 'Agent Hub',
        body: 'Skills, instructions, hooks and MCP configs for every agent, editable in one place and kept in sync. Install a skill from a link after reviewing it.'
      }
    ]
  },
  {
    label: 'Editor and terminal',
    items: [
      { title: 'Editor', body: 'CodeMirror 6 with tabs, diffs, ⌘P and ⌘F.' },
      {
        title: 'Language plugins',
        body: 'One click installs a formatter, a language server and a linter, from pinned, checksummed downloads.'
      },
      { title: 'Terminal', body: 'PTY tabs per project, with suggestions from your own history.' },
      { title: 'Git', body: 'Changes, commits, branches, pull requests and review notes on diff lines.' },
      {
        title: 'Themes',
        body: 'Nineteen dark and light themes, plus imported VS Code themes and file icon themes.'
      }
    ]
  },
  {
    label: 'Everywhere else',
    items: [
      {
        title: 'Phone app',
        body: 'Pair by QR, then answer the Inbox, steer automations and open terminals from iOS or Android.'
      },
      { title: 'Environments', body: 'Another computer running Mood Code becomes a place to run threads.' },
      {
        title: 'Activity monitor',
        body: 'CPU and memory for each thread and terminal. Stop a runaway dev server.'
      },
      {
        title: 'Usage',
        body: 'Meters for Claude and Codex, and a dashboard of cost and tokens from each CLI’s own logs.'
      },
      { title: 'Languages', body: 'English and German.' }
    ]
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

const FeatureColumn = ({ label, items, start }: { label: string; items: ReadonlyArray<Feature>; start: number }) => (
  <div>
    <h3 className='border-b pb-3 label'>{label}</h3>
    <ol>
      {items.map((item, index) => (
        <li key={item.title} className='flex gap-6 border-b py-5 last:border-b-0'>
          <span className='w-5 shrink-0 font-mono text-[11px] leading-[1.6] text-dim'>
            {String(start + index).padStart(2, '0')}
          </span>
          <div>
            <h4 className='text-[14px] leading-snug font-semibold text-foreground'>{item.title}</h4>
            <p className='mt-1.5 text-[13px] leading-relaxed text-muted-foreground'>{item.body}</p>
          </div>
        </li>
      ))}
    </ol>
  </div>
)

const Features = () => {
  const starts = FEATURE_GROUPS.map((_, index) =>
    FEATURE_GROUPS.slice(0, index).reduce((sum, group) => sum + group.items.length, 1)
  )

  return (
    <section id='features' aria-labelledby='features-title' className='section'>
      <div className='wrap'>
        <SectionHead
          id='features-title'
          label='What is in the window'
          title='Nineteen things, one app.'
          lede='Everything below ships today. Nothing needs an account.'
        />
        <div className='mt-12 grid gap-10 lg:grid-cols-3 lg:gap-12'>
          {FEATURE_GROUPS.map((group, index) => (
            <FeatureColumn key={group.label} label={group.label} items={group.items} start={starts[index] ?? 1} />
          ))}
        </div>
        <div className='mt-14 border-y py-5'>
          <h3 className='label'>Runs</h3>
          <p className='mt-3 font-mono text-[12px] leading-relaxed text-muted-foreground'>{RUNS.join(' · ')}</p>
        </div>
      </div>
    </section>
  )
}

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

const MARK_LABEL: Record<Mark, string> = { yes: 'Yes', some: 'Some', no: 'No' }

const MarkGlyph = ({ mark }: { mark: Mark }) => {
  switch (mark) {
    case 'yes':
      return <circle cx={6} cy={6} r={4.5} fill='currentColor' />
    case 'some':
      return (
        <>
          <circle cx={6} cy={6} r={4.25} fill='none' stroke='currentColor' strokeWidth={1.25} />
          <path d='M6 1.75a4.25 4.25 0 0 0 0 8.5Z' fill='currentColor' />
        </>
      )
    case 'no':
      return <circle cx={6} cy={6} r={4.25} fill='none' stroke='currentColor' strokeWidth={1.25} />
  }
}

const MarkCell = ({ mark, ours = false }: { mark: Mark; ours?: boolean }) => (
  <td className={`px-2 py-3 text-center sm:px-4 ${ours ? 'bg-surface' : ''}`}>
    <span
      className={`inline-flex items-center gap-1.5 font-mono text-[11px] ${mark === 'no' ? 'text-dim' : 'text-muted-foreground'}`}
    >
      <svg viewBox='0 0 12 12' aria-hidden='true' className='size-3 text-foreground'>
        <MarkGlyph mark={mark} />
      </svg>
      <span className='max-sm:sr-only'>{MARK_LABEL[mark]}</span>
    </span>
  </td>
)

const Compare = () => (
  <section id='compare' aria-labelledby='compare-title' className='section'>
    <div className='wrap'>
      <SectionHead
        id='compare-title'
        label='Compare'
        title='Next to IDEs and agent wrappers.'
        lede='An IDE with an agent panel keeps one agent. A wrapper keeps the agents but sends you elsewhere to read the code. Mood Code keeps both.'
      />
      <div className='mt-12 overflow-x-auto'>
        <table className='w-full border-collapse text-left'>
          <thead>
            <tr className='border-b'>
              <th scope='col' className='py-3 pr-4 label'>
                Feature
              </th>
              <th scope='col' className='w-[16%] bg-surface px-2 py-3 text-center text-[12px] font-semibold sm:px-4'>
                Mood Code
              </th>
              <th scope='col' className='w-[16%] px-2 py-3 text-center text-[12px] font-medium sm:px-4'>
                IDEs<span className='max-sm:sr-only'> with an agent</span>
              </th>
              <th scope='col' className='w-[16%] px-2 py-3 text-center text-[12px] font-medium sm:px-4'>
                <span className='sm:hidden'>Wrappers</span>
                <span className='max-sm:hidden'>Agent wrappers</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {COMPARISON.map((item) => (
              <tr key={item.row} className='border-b'>
                <th scope='row' className='py-3 pr-4 text-[13px] font-normal text-foreground'>
                  {item.row}
                </th>
                <MarkCell mark={item.ours} ours />
                <MarkCell mark={item.ides} />
                <MarkCell mark={item.wrappers} />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className='mt-6 text-[12px] text-dim'>“Some” means it depends on the product or needs an extension.</p>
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
    <Compare />
    <Privacy />
    <Faq />
    <Download />
  </>
)

export const Route = createFileRoute('/')({ component: Home })
