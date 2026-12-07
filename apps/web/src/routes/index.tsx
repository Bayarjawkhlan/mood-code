import { createFileRoute, Link } from '@tanstack/react-router'
import {
  BrainIcon,
  CalendarClockIcon,
  KeyboardIcon,
  type LucideIcon,
  PaletteIcon,
  SearchIcon,
  SquareTerminalIcon
} from 'lucide-react'

import { DiffPreview } from '@/components/diff-preview'
import { GithubMark } from '@/components/github-mark'
import { Screenshot } from '@/components/screenshot'
import { REPO_URL } from '@/lib/site'

const AGENTS = ['Claude Code', 'Codex', 'OpenCode', 'Gemini CLI', 'Muse Code']

const SESSION_FEATURES = [
  {
    title: 'Up to three sessions side by side',
    body: 'Drag a session to the edge of a split to open it there. ⌘1 to ⌘9 jump between sessions.'
  },
  {
    title: 'Asks before it edits',
    body: 'Four access levels, from Supervised to Full access, with approval cards inside the chat.'
  },
  {
    title: 'Rewinds, forks and queues',
    body: 'Rewind to any prompt, fork a session, or queue the next prompt while a turn is running.'
  },
  {
    title: 'Resumes after a usage limit',
    body: 'A turn stopped by a limit shows when it resets, and can pick up again a minute after.'
  }
]

const EXTRAS: ReadonlyArray<{ icon: LucideIcon; title: string; body: string }> = [
  {
    icon: SquareTerminalIcon,
    title: 'Terminal tabs per project',
    body: 'Ghost suggestions come from a local history of 5,000 commands per project.'
  },
  {
    icon: SearchIcon,
    title: 'Project search',
    body: 'Match case, whole word, regex, include and exclude globs, streamed as it finds.'
  },
  {
    icon: BrainIcon,
    title: 'Memory in Markdown',
    body: 'Agents read a vault of notes you own. A strict curator saves at most three changes, each with Undo.'
  },
  {
    icon: CalendarClockIcon,
    title: 'Scheduled runs',
    body: 'Schedules keep running from the menu bar after the window closes, and each run is a session.'
  },
  {
    icon: KeyboardIcon,
    title: 'Cursor keybindings',
    body: 'Every command is rebindable, two-step keys included, and every icon shows its shortcut.'
  },
  {
    icon: PaletteIcon,
    title: 'Theme editor',
    body: 'Edit every colour of any theme with a live preview and keep it as your own.'
  }
]

const SectionHeading = ({ eyebrow, title, body }: { eyebrow: string; title: string; body: string }) => (
  <div className="max-w-2xl">
    <p className="eyebrow mb-3">{eyebrow}</p>
    <h2 className="text-3xl font-semibold tracking-tight text-balance text-primary md:text-4xl">{title}</h2>
    <p className="mt-4 text-base text-pretty text-muted-foreground md:text-lg">{body}</p>
  </div>
)

const Home = () => (
  <>
    <section className="overflow-hidden pt-16 pb-20 md:pt-24 md:pb-28">
      <div className="wrap">
        <div className="max-w-3xl">
          <p className="eyebrow enter">Open source desktop app</p>
          <h1
            className="enter mt-4 text-4xl font-semibold tracking-tight text-balance text-primary sm:text-5xl md:text-6xl"
            style={{ animationDelay: '60ms' }}
          >
            A desktop harness for Claude Code and Codex
          </h1>
          <p
            className="enter mt-6 max-w-2xl text-lg text-pretty text-muted-foreground md:text-xl"
            style={{ animationDelay: '120ms' }}
          >
            Run agent sessions side by side, read and edit the code they change in a Zed-like editor, and keep a
            terminal below it. One Tauri window instead of two Electron apps.
          </p>
          <div className="enter mt-8 flex flex-col gap-3 sm:flex-row" style={{ animationDelay: '180ms' }}>
            <Link to="/download" className="btn-primary px-5">
              Download Mood Code
            </Link>
            <a href={REPO_URL} className="btn-secondary px-5">
              <GithubMark className="size-4" />
              See the source
            </a>
          </div>
          <p className="enter mt-6 text-sm text-muted-foreground" style={{ animationDelay: '240ms' }}>
            Free. No account, no analytics. Uses the agent CLIs you are already signed in to.
          </p>
        </div>
        <Screenshot
          className="enter mt-14 md:mt-16"
          style={{ animationDelay: '300ms' }}
          cropOnPhone
          src="/screenshots/app-dark.webp"
          alt="Mood Code with a Claude Code session that added rate limiting to an invoices API, the session list on the left and the Git tab on the right"
          width={2400}
          height={1515}
          fetchPriority="high"
        />
      </div>
    </section>

    <section id="sessions" className="border-t py-20 md:py-28">
      <div className="wrap grid items-center gap-12 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] lg:gap-16">
        <div>
          <SectionHeading
            eyebrow="Sessions"
            title="Every agent CLI in one session list"
            body="Mood Code drives the official command line tools you are signed in to, so your own plan, models and limits apply."
          />
          <ul className="mt-6 flex flex-wrap gap-2" aria-label="Supported agents">
            {AGENTS.map((agent) => (
              <li key={agent} className="rounded-md border bg-card px-3 py-1.5 font-mono text-xs text-primary">
                {agent}
              </li>
            ))}
          </ul>
          <dl className="mt-10 grid gap-x-8 gap-y-6 sm:grid-cols-2">
            {SESSION_FEATURES.map((feature) => (
              <div key={feature.title}>
                <dt className="font-medium text-primary">{feature.title}</dt>
                <dd className="mt-1.5 text-sm text-muted-foreground">{feature.body}</dd>
              </div>
            ))}
          </dl>
        </div>
        <div className="mx-auto w-full max-w-md lg:max-w-none">
          <Screenshot
            src="/screenshots/sessions.webp"
            alt="The session list with four sessions from Claude Code and Codex, each with its project, title and time worked"
            width={545}
            height={700}
            loading="lazy"
            className="mx-auto max-w-xs"
          />
        </div>
      </div>
    </section>

    <section id="editor" className="border-t py-20 md:py-28">
      <div className="wrap">
        <SectionHeading
          eyebrow="Editor and Git"
          title="A code editor and Git beside every session"
          body="CodeMirror tabs with ⌘P and ⌘F, two editor groups, diff tabs and format on save with the project's own Prettier or Biome. Commit, push and open a pull request from the Git tab."
        />
        <div className="mt-12 grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_18rem]">
          <DiffPreview />
          <Screenshot
            src="/screenshots/git-panel.webp"
            alt="The Git tab on branch rate-limit-invoices with two changed files and a Commit button"
            width={597}
            height={860}
            loading="lazy"
            className="mx-auto hidden w-full max-w-72 lg:block"
          />
        </div>
      </div>
    </section>

    <section id="themes" className="border-t py-20 md:py-28">
      <div className="wrap">
        <SectionHeading
          eyebrow="Themes"
          title="Eighteen themes for the app, editor and terminal"
          body="GitHub, VS Code's Modern and Monokai, T3 Code's palettes and our own dark default. Import any VS Code theme from Open VSX, a file or a link."
        />
        <Screenshot
          className="mt-12"
          cropOnPhone
          src="/screenshots/app-light.webp"
          alt="Mood Code in the GitHub Light Default theme with the Files tab open"
          width={2400}
          height={1515}
          loading="lazy"
        />
      </div>
    </section>

    <section id="features" className="border-t py-20 md:py-28">
      <div className="wrap">
        <SectionHeading
          eyebrow="Also included"
          title="Terminal, search, memory and schedules"
          body="The parts of a coding day that usually need another app, kept in the same window."
        />
        <ul className="mt-12 grid gap-px overflow-hidden rounded-xl border bg-border sm:grid-cols-2 lg:grid-cols-3">
          {EXTRAS.map(({ icon: Icon, title, body }) => (
            <li key={title} className="bg-background p-6">
              <Icon className="size-5 text-accent" strokeWidth={1.5} aria-hidden="true" />
              <h3 className="mt-4 font-medium text-primary">{title}</h3>
              <p className="mt-1.5 text-sm text-muted-foreground">{body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>

    <section className="border-t bg-card py-20 md:py-28">
      <div className="wrap flex flex-col items-start gap-8 md:flex-row md:items-end md:justify-between">
        <div className="max-w-xl">
          <h2 className="text-3xl font-semibold tracking-tight text-primary md:text-4xl">Mood Code is free to use</h2>
          <p className="mt-4 text-muted-foreground md:text-lg">
            Download a release for macOS, Windows or Linux, or build it from source with pnpm and Rust. A phone app
            that pairs by QR code is on the way.
          </p>
        </div>
        <div className="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
          <Link to="/download" className="btn-primary px-5">
            Download Mood Code
          </Link>
          <Link to="/mobile" className="btn-secondary px-5">
            Read about the phone app
          </Link>
        </div>
      </div>
    </section>
  </>
)

export const Route = createFileRoute('/')({ component: Home })
