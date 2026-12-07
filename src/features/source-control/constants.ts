import type { GitMissingReason, ScmProvider } from '@/lib/ipc'

import type { ScmRow } from './types'

export const SCM_PROVIDERS = ['github', 'gitlab', 'forgejo', 'azureDevops'] as const satisfies ReadonlyArray<ScmProvider>

// Bitbucket has no official CLI, so it is listed without a switch.
export const SCM_ROWS = ['github', 'gitlab', 'forgejo', 'bitbucket', 'azureDevops'] as const satisfies ReadonlyArray<ScmRow>

type ProviderInfo = { name: string; cli: string; download: string; uses: string | null; note: string | null }

export const PROVIDER_INFO: Record<ScmProvider, ProviderInfo> = {
  github: {
    name: 'GitHub',
    cli: 'gh',
    download: 'https://cli.github.com',
    uses: 'Issues and Create PR use it.',
    note: null
  },
  gitlab: { name: 'GitLab', cli: 'glab', download: 'https://gitlab.com/gitlab-org/cli', uses: null, note: null },
  forgejo: {
    name: 'Forgejo / Gitea',
    cli: 'fj',
    download: 'https://codeberg.org/forgejo-contrib/forgejo-cli',
    uses: null,
    note: 'Sign in opens Codeberg. For another server, run fj -H <host> auth login in a terminal.'
  },
  azureDevops: {
    name: 'Azure DevOps',
    cli: 'az',
    download: 'https://learn.microsoft.com/cli/azure/install-azure-cli-macos',
    uses: null,
    note: null
  }
}

export const DEFAULT_SCM_PROVIDERS: Array<ScmProvider> = ['github']

export const GIT_INSTALL = {
  commandLineTools: 'xcode-select --install',
  homebrew: 'brew install git',
  download: 'https://git-scm.com/downloads'
}

export const GIT_MISSING_TEXT: Record<GitMissingReason, { title: string; description: string }> = {
  commandLineTools: {
    title: 'Git needs Apple’s Command Line Tools',
    description:
      'macOS ships git only as part of the Command Line Tools, which are not installed. Commits, branches, diffs and “Revert files too” are off until they are.'
  },
  notFound: {
    title: 'Git is not installed',
    description: 'Commits, branches, diffs and “Revert files too” are off until git is installed.'
  },
  broken: {
    title: 'Git does not run',
    description: 'Git is installed but failed to start, so Mood Code’s git features are off.'
  }
}

export const RECHECK_MS = 4_000
export const PROVIDER_INSTALL_LIMIT_MS = 10 * 60_000
// The Command Line Tools installer is a separate app that downloads for several minutes.
export const GIT_INSTALL_LIMIT_MS = 20 * 60_000

export const GITHUB_OFF = 'GitHub is off in Settings → Source control'
