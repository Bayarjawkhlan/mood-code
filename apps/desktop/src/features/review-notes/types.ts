// `old` is the version before the change (HEAD or the pull request's base), `new` the working tree or the head.
export type NoteSide = 'old' | 'new'

// `from` and `to` are 1-based and inclusive; `quote` holds those lines as they read when the note was written.
export type ReviewNote = {
  id: string
  path: string
  side: NoteSide
  from: number
  to: number
  quote: Array<string>
  text: string
  outdated: boolean
  createdAt: number
}

// A local review belongs to a project folder; a pull request's to the pull request. `root` is the local project of
// the pull request's repository, when one is open.
export type ReviewTarget =
  | { kind: 'local'; root: string }
  | { kind: 'pr'; repo: string; number: number; root: string | null }

export type ReviewKey = string

// What a diff view needs to place notes: which review, which file and which side of it.
export type NoteScope = { key: ReviewKey; path: string; side: NoteSide }

export type LineRange = { from: number; to: number }
