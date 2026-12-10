import { createFileRoute } from '@tanstack/react-router'
import { REPO_URL } from '@/lib/site'

const UPDATED = '2026-12-07'
const UPDATED_LABEL = '7 December 2026'

const Privacy = () => (
  <article className='py-16 md:py-24'>
    <div className='wrap'>
      <header className='max-w-3xl'>
        <p className='enter font-mono text-sm font-medium text-orange'>Privacy policy</p>
        <h1
          className='mt-4 enter text-5xl font-semibold tracking-[-0.045em] text-white md:text-6xl'
          style={{ animationDelay: '60ms' }}
        >
          Privacy policy for the Mood Code desktop app
        </h1>
        <p className='mt-4 enter text-sm text-muted-foreground' style={{ animationDelay: '120ms' }}>
          Last updated <time dateTime={UPDATED}>{UPDATED_LABEL}</time>
        </p>
      </header>

      <div className='prose-page mt-10 max-w-3xl'>
        <div className='rounded-3xl border bg-surface p-6'>
          <p className='!mb-0 !max-w-none text-white'>
            Mood Code has no account, no analytics, no telemetry, no crash reporting and no server of its own. Your
            code, prompts and threads stay on your computer, except where you send them to a service you chose, such as
            the agent CLI you run. The project never receives them.
          </p>
        </div>

        <h2>What stays on your computer</h2>
        <p>Mood Code keeps its data in files on your computer, in these places:</p>
        <ul>
          <li>
            <strong>The app data folder</strong>:{' '}
            <code>~/Library/Application Support/io.github.bayarjawkhlan.moodcode</code> on macOS,{' '}
            <code>%APPDATA%\io.github.bayarjawkhlan.moodcode</code> on Windows and{' '}
            <code>~/.local/share/io.github.bayarjawkhlan.moodcode</code> on Linux. It holds <code>state.json</code>{' '}
            (settings, projects, threads with their chat history, layout, provider and model choices, keybindings),
            scratch folders for threads without a project, project icons, the terminal command history (a SQLite file,
            up to 5,000 commands per project), downloaded formatters and the voice model.
          </li>
          <li>
            <strong>The Mood Code folder</strong>: <code>~/.mood-code</code>, with the memory vault (Markdown notes) and
            your schedules.
          </li>
          <li>
            <strong>The macOS keychain</strong>: secret environment values you add to a provider, such as an API key.
          </li>
          <li>
            When the <code>MOOD_CODE_DATA_DIR</code> environment variable is set, all of the above goes to that folder
            instead.
          </li>
        </ul>
        <p>
          Voice input is transcribed on your computer with whisper.cpp. The recording never leaves the machine. Deleting
          these folders and the keychain entries removes everything Mood Code has stored.
        </p>

        <h2>What connects to the internet, and when</h2>
        <p>Every connection below belongs to a feature you use. Mood Code has no background check-in of its own.</p>

        <h3>Agent CLIs</h3>
        <p>
          Claude Code, Codex, OpenCode, Gemini CLI and Muse Code run as separate programs on your computer, signed in
          with your own account. They send your prompts, the files they read and their tool results to their vendor
          (Anthropic, OpenAI, Google or the provider you set up), under that vendor’s terms and privacy policy. Mood
          Code starts them and shows their output; it does not proxy or copy the traffic. Features that ask an agent for
          you, such as a generated commit message, a scheduled run or the memory curator, go through the same CLIs. The
          curator (Claude Haiku by default) reads a finished thread after it idles; turn it off in Settings, Memory.
        </p>

        <h3>Usage meters</h3>
        <p>
          To show your Claude limits, Mood Code reads Claude Code’s sign-in token from the keychain and asks{' '}
          <code>api.anthropic.com</code> for your usage, once a minute while the usage view or the Providers settings
          are open. The token is only sent there and is never written to disk or to a log. Codex limits come from the
          Codex CLI itself.
        </p>

        <h3>Git and source control</h3>
        <p>
          Fetch, pull, push and pull requests run <code>git</code> and the provider CLI you turned on (<code>gh</code>,{' '}
          <code>glab</code>, <code>fj</code> or <code>az</code>), which talk to your remotes with your own sign-in.
          Install buttons run Homebrew or the vendor’s install command in a terminal tab you can see.
        </p>

        <h3>Themes</h3>
        <p>
          Searching for a theme or adding one from the theme list contacts the Open VSX registry at{' '}
          <code>open-vsx.org</code>. Importing a theme by link downloads that one file; only public addresses are
          allowed.
        </p>

        <h3>Formatters and the voice model</h3>
        <p>
          When a file needs a formatter you do not have, Mood Code can download Ruff, shfmt or google-java-format from
          their GitHub releases, or clang-format from PyPI (<code>files.pythonhosted.org</code>). Each download is a
          pinned version checked against a known checksum. Turning on voice input downloads the Whisper base model
          (about 148 MB) once from Hugging Face.
        </p>

        <h3>Links</h3>
        <p>Links in agent replies, issues and settings open in your default browser.</p>

        <h3>Updates (planned)</h3>
        <p>
          Mood Code does not check for updates today. A later version will check the project’s GitHub Releases for a new
          version; that request goes to GitHub and carries no personal data beyond what any download from GitHub does.
        </p>

        <h3 id='mobile'>Phone pairing (planned)</h3>
        <p>
          The phone app is not released yet. When it ships, it will pair with the desktop app by QR code and talk to it
          directly, encrypted end to end, with no relay server in between. This policy will be updated before it is
          available.
        </p>

        <h2>This website</h2>
        <p>
          This site is a set of static pages hosted on Cloudflare Pages. It sets no cookies and runs no analytics; its
          fonts are served from the site itself. Cloudflare handles the requests and may keep standard server logs. The
          download page asks the GitHub API for the latest release from your browser, so GitHub sees that request.
        </p>

        <h2>Children</h2>
        <p>Mood Code is a developer tool and is not directed at children. It collects no data from anyone.</p>

        <h2>Changes and contact</h2>
        <p>
          Changes to this policy are made in the public repository, so every edit has a date and a history. Questions go
          to <a href={`${REPO_URL}/issues`}>GitHub issues</a>.
        </p>
      </div>
    </div>
  </article>
)

export const Route = createFileRoute('/privacy')({ component: Privacy })
