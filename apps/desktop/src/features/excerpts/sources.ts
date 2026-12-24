import { t } from '@lingui/core/macro'
import { toast } from 'sonner'
import { unsavedTexts } from '@/features/editor/buffers'
import { lineHunks } from '@/features/editor/merge'
import { isRemotePath } from '@/features/environments/mirror'
import { refuseOnRemote } from '@/features/environments/utils'
import { joinPath } from '@/features/files/paths'
import { useGit } from '@/features/git/store'
import type { ProblemFile } from '@/features/problems/types'
import { sortedFiles } from '@/features/search/results'
import type { PlacesList } from '@/features/search/types'
import { ipc } from '@/lib/ipc'
import type { SearchFile } from '@/lib/ipc'
import { MAX_EXCERPTS } from './constants'
import type { FilePlaces, Place, Unread } from './types'
import { openExcerpts } from './views'

const placesIn = (files: ReadonlyArray<SearchFile>): Array<FilePlaces> =>
  sortedFiles(files).map(({ path, matches }) => ({
    path,
    places: matches.map(({ line, column, length, text }) => ({
      first: line,
      last: line + text.split('\n').length - 1,
      column,
      length
    }))
  }))

export const openSearch = (query: string, files: ReadonlyArray<SearchFile>) => {
  if (files.length === 0) toast.info(t`There are no search results to open.`)
  else void openExcerpts(t`Search: ${query}`, placesIn(files))
}

export const placesTitle = ({ kind, name }: Pick<PlacesList, 'kind' | 'name'>) => {
  switch (kind) {
    case 'references':
      return t`References to ${name}`
    case 'implementations':
      return t`Implementations of ${name}`
    case 'typeDefinitions':
      return t`Types of ${name}`
  }
}

export const openPlaces = (places: PlacesList) => void openExcerpts(placesTitle(places), placesIn(places.files))

export const openProblems = (files: ReadonlyArray<ProblemFile>) => {
  const places = files
    .filter(({ problems }) => problems.length > 0)
    .map(({ path, problems }) => ({ path, places: problems.map(({ line }) => ({ first: line, last: line })) }))
  if (places.length === 0) toast.info(t`There are no problems to open.`)
  else void openExcerpts(t`Problems`, places)
}

const linesOf = (text: string) => text.split('\n')

const changedPlaces = async (root: string, relativePath: string): Promise<ReadonlyArray<Place> | null> => {
  const path = joinPath(root, relativePath)
  const { original, modified } = await ipc.gitFileVersions(root, relativePath)
  if (!modified) return null
  const now = linesOf(unsavedTexts().find((unsaved) => unsaved.path === path)?.text ?? modified.text)
  if (original === null) return [{ first: 1, last: now.length }]
  return lineHunks(linesOf(original), now).map(({ fromB, toB }) => ({
    first: fromB + 1,
    last: Math.max(toB, fromB + 1)
  }))
}

const READERS = 8

export const openChanges = async (root: string) => {
  if (isRemotePath(root)) {
    refuseOnRemote()
    return
  }
  const { status, root: statusRoot } = useGit.getState()
  const files = statusRoot === root && status ? [...new Set(status.files.map((file) => file.path))] : []
  if (files.length === 0) {
    toast.info(t`There are no uncommitted changes to open.`)
    return
  }
  const found = new Map<string, ReadonlyArray<Place>>()
  const unread: Array<Unread> = []
  const waiting = files.slice(0, MAX_EXCERPTS)
  const work = async () => {
    for (let file = waiting.shift(); file !== undefined; file = waiting.shift()) {
      const path = joinPath(root, file)
      try {
        const places = await changedPlaces(root, file)
        if (!places) unread.push({ path, reason: t`deleted` })
        else if (places.length > 0) found.set(path, places)
      } catch (error) {
        unread.push({ path, reason: error instanceof Error ? error.message : String(error) })
      }
    }
  }
  await Promise.all(Array.from({ length: READERS }, work))
  const places = files.flatMap((file) => {
    const own = found.get(joinPath(root, file))
    return own ? [{ path: joinPath(root, file), places: own }] : []
  })
  await openExcerpts(t`Uncommitted changes`, places, { unread, files: Math.max(files.length - MAX_EXCERPTS, 0) })
}
