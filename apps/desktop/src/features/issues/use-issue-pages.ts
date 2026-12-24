import { useEffect, useState } from 'react'

type Linked = { url: string }

// `total` is left out where the service does not say how many there are. `leftOut` counts issues that are not shown.
type Page<Issue> = { issues: Array<Issue>; nextCursor: string | null; total?: number; leftOut?: number }

type Loader<Issue> = (after: string | null) => Promise<Page<Issue>>

type Ready<Issue> = {
  status: 'ready'
  issues: Array<Issue>
  nextCursor: string | null
  total: number | null
  leftOut: number
  isLoadingMore: boolean
  moreProblem: string | null
  now: number
}

type Pages<Issue> = Ready<Issue> | { status: 'failed'; message: string }

// `load` stands for the filters: a new one starts over, and what an older one still answers is dropped.
// An issue that changed while the user read moves in the order, so a later page can hold it again.
export const withMore = <Issue extends Linked>(known: ReadonlyArray<Issue>, more: ReadonlyArray<Issue>) => {
  const urls = new Set(known.map(({ url }) => url))
  return [...known, ...more.filter(({ url }) => !urls.has(url))]
}

export const readyOf = <Issue extends Linked>(
  { issues, nextCursor, total, leftOut }: Page<Issue>,
  now: number
): Ready<Issue> => ({
  status: 'ready',
  issues,
  nextCursor,
  total: total ?? null,
  leftOut: leftOut ?? 0,
  isLoadingMore: false,
  moreProblem: null,
  now
})

export const withPage = <Issue extends Linked>(
  ready: Ready<Issue>,
  { issues, nextCursor, leftOut }: Page<Issue>
): Ready<Issue> => ({
  ...ready,
  issues: withMore(ready.issues, issues),
  nextCursor,
  leftOut: ready.leftOut + (leftOut ?? 0),
  isLoadingMore: false
})

export const useIssuePages = <Issue extends Linked>(load: Loader<Issue> | null) => {
  const [state, setState] = useState<{ load: Loader<Issue>; pages: Pages<Issue> } | null>(null)

  useEffect(() => {
    if (!load) return
    let isCurrent = true
    void load(null)
      .then((page) => readyOf(page, Date.now()))
      .catch((error: unknown) => ({ status: 'failed' as const, message: String(error) }))
      .then((pages) => {
        if (isCurrent) setState({ load, pages })
      })
    return () => {
      isCurrent = false
    }
  }, [load])

  const pages = state !== null && state.load === load ? state.pages : null

  const loadMore = () => {
    if (!load || pages?.status !== 'ready' || pages.nextCursor === null || pages.isLoadingMore) return
    const patch = (change: (ready: Ready<Issue>) => Ready<Issue>) =>
      setState((current) =>
        current?.load === load && current.pages.status === 'ready' ? { load, pages: change(current.pages) } : current
      )
    patch((ready) => ({ ...ready, isLoadingMore: true, moreProblem: null }))
    load(pages.nextCursor)
      .then((page) => patch((ready) => withPage(ready, page)))
      .catch((error: unknown) => patch((ready) => ({ ...ready, isLoadingMore: false, moreProblem: String(error) })))
  }

  return { pages, loadMore }
}

export type IssuePages<Issue extends Linked> = ReturnType<typeof useIssuePages<Issue>>
