import type { Text } from '@codemirror/state'
import type { DiskChange } from '@/features/editor/types'

// Whole lines: `from` and `to` in the text of the file, `at` and `end` in the text of the view. One line break, which
// belongs to no file, lies between two excerpts.
export type Excerpt = { path: string; from: number; to: number; at: number; end: number }

// The excerpts of one file follow each other in its order and never touch.
export type Excerpts = { docs: ReadonlyMap<string, Text>; list: ReadonlyArray<Excerpt> }

// From 1, both included.
export type Lines = { first: number; last: number }

// `column` and `length` are known for a place that is worth a mark.
export type Place = Lines & { column?: number; length?: number }

export type FilePlaces = { path: string; places: ReadonlyArray<Place> }

export type FileLines = { path: string; lines: ReadonlyArray<Lines> }

export type FileNote = { isDirty: boolean; disk: DiskChange['kind'] | null }

// Why a file takes no edits here: `loading` while its text is read again, `gone` when it could not be.
export type Lock = 'readOnly' | 'loading' | 'gone'

export type Unread = { path: string; reason: string }
