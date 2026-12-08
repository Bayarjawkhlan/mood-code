# Git

- Work happens on a branch. It reaches `main` only through a pull request that passes the `Check` gate, squash merged.
- The pull request title is a conventional commit: it becomes the commit on `main`.
- Never push on your own, and ask before opening a pull request.
- Never rewrite pushed history (no force push, rebase or amend of pushed commits).
- No AI attribution: no `Co-Authored-By` trailer naming an AI model or tool, no "Generated with" line in PRs.
- Commit messages and PR titles use conventional commits: `feat(editor): save with cmd+s`,
  `fix(agents): keep codex session id on resume`. Scopes: `ui`, `editor`, `threads`, `files`, `git`, `agents`, `fs`,
  `settings`, `docs`, `deps`, `native`, `web`, `remote`, `protocol`, `tooling`, `ci`, `i18n`.
- The repository uses SHA-256 object hashes (GitHub's newer format). A clone or a new repo must be created with
  `git init --object-format=sha256` or pushes fail with "does not support this repository's hash algorithm".
