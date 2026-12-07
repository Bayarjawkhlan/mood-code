import { Link } from '@tanstack/react-router'

import { GithubMark } from '@/components/github-mark'
import { NAV, REPO_URL } from '@/lib/site'

export const SiteFooter = () => (
  <footer className="border-t bg-card">
    <div className="wrap flex flex-col gap-8 py-10 md:flex-row md:items-start md:justify-between">
      <div className="flex flex-col gap-3">
        <Link to="/" className="flex items-center gap-2.5 font-semibold text-primary">
          <img src="/favicon.svg" alt="" width={24} height={24} className="size-6" />
          Mood Code
        </Link>
        <p className="max-w-xs text-sm text-muted-foreground">
          Agent sessions, a code editor and a terminal in one desktop window.
        </p>
      </div>
      <nav aria-label="Footer" className="grid grid-cols-2 gap-x-10 sm:grid-cols-3">
        {NAV.map((item) => (
          <Link
            key={item.to}
            to={item.to}
            className="flex min-h-11 items-center text-sm text-muted-foreground transition-colors hover:text-primary"
          >
            {item.label}
          </Link>
        ))}
        <a
          href={REPO_URL}
          className="flex min-h-11 items-center gap-2 text-sm text-muted-foreground transition-colors hover:text-primary"
        >
          <GithubMark className="size-4" />
          GitHub
        </a>
      </nav>
    </div>
  </footer>
)
