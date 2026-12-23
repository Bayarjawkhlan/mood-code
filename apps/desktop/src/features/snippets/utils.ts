import { plural, t } from '@lingui/core/macro'
import { open, save } from '@tauri-apps/plugin-dialog'
import { toast } from 'sonner'
import { baseName } from '@/features/files/paths'
import { PLAIN_FORMAT, textOf } from '@/features/files/text'
import { applyWithUndo } from '@/features/settings/reset'
import { useSettings } from '@/features/settings/store'
import { formattingLocale } from '@/lib/i18n'
import { ipc } from '@/lib/ipc'
import { KNOWN_LANGUAGES } from './languages'
import { MAX_BODY, MAX_SNIPPETS, readSnippetFile, snippetFileText, withImported } from './library'
import type { SnippetFile } from './library'
import type { UserSnippet } from './types'

const FILE_NAME = 'mood-code.code-snippets'

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error))

const formatNumber = (value: number) => value.toLocaleString(formattingLocale())

const ownSnippets = () => useSettings.getState().snippets

// Settings read these limits again at the next start and would drop what is over them.
export const whyNotSaved = ({ id, body }: Pick<UserSnippet, 'body'> & { id: string | null }) => {
  const max = formatNumber(MAX_BODY)
  const most = formatNumber(MAX_SNIPPETS)
  if (body.length > MAX_BODY) return t`The text is too long: a snippet can have ${max} characters.`
  const snippets = ownSnippets()
  const isNew = !snippets.some((snippet) => snippet.id === id)
  return isNew && snippets.length >= MAX_SNIPPETS ? t`You have ${most} snippets, which is the most there can be.` : null
}

export const saveSnippet = (snippet: UserSnippet) => {
  const snippets = ownSnippets()
  const isNew = !snippets.some(({ id }) => id === snippet.id)
  useSettings.getState().update({
    snippets: isNew ? [...snippets, snippet] : snippets.map((item) => (item.id === snippet.id ? snippet : item))
  })
}

export const deleteSnippet = ({ id, name }: UserSnippet) =>
  applyWithUndo({ snippets: ownSnippets().filter((snippet) => snippet.id !== id) }, t`Deleted ${name}`)

const readFile = async (path: string): Promise<SnippetFile | null> => {
  const name = baseName(path)
  try {
    const file = readSnippetFile(textOf(await ipc.readFile(path)).text, name, KNOWN_LANGUAGES)
    if (!file) toast.error(t`${name} is not a snippet file`)
    return file
  } catch (error) {
    toast.error(t`Could not read ${name}`, { description: reasonOf(error) })
    return null
  }
}

const NAMES_SHOWN = 8

const namesIn = (names: ReadonlyArray<string>) => {
  const shown = names.slice(0, NAMES_SHOWN).join(', ')
  const more = names.length - NAMES_SHOWN
  return more > 0 ? t`${shown} and ${more} more` : shown
}

export const importSnippets = async () => {
  try {
    const paths = await open({
      multiple: true,
      title: t`Import snippets`,
      filters: [{ name: t`VS Code snippets`, extensions: ['code-snippets', 'json'] }]
    })
    if (paths === null) return
    const files = (await Promise.all(paths.map(readFile))).filter((file) => file !== null)
    const imported = files.flatMap((file) => file.snippets)
    const previous = ownSnippets()
    const { snippets, left } = withImported(previous, imported)
    const skipped = namesIn(files.flatMap((file) => file.skipped))
    const tooLong = namesIn(files.flatMap((file) => file.tooLong))
    const over = namesIn(left.map(({ name }) => name))
    const max = formatNumber(MAX_BODY)
    const most = formatNumber(MAX_SNIPPETS)
    const description =
      [
        skipped && t`Left out, because they have no prefix or no text: ${skipped}`,
        tooLong && t`Left out, because they are longer than ${max} characters: ${tooLong}`,
        over && t`Left out, because there can be only ${most} snippets: ${over}`
      ]
        .filter(Boolean)
        .join('. ') || undefined
    if (imported.length === 0) {
      if (files.length > 0) toast.info(t`No snippets found in it`, { description })
      return
    }
    const count = imported.length - left.length
    useSettings.getState().update({ snippets })
    toast(plural(count, { one: '# snippet imported', other: '# snippets imported' }), {
      description,
      action: { label: t`Undo`, onClick: () => useSettings.getState().update({ snippets: previous }) }
    })
  } catch (error) {
    toast.error(t`Could not import the snippets`, { description: reasonOf(error) })
  }
}

export const exportSnippets = async () => {
  try {
    const path = await save({ defaultPath: FILE_NAME, title: t`Export snippets` })
    if (path === null) return
    await ipc.writeFile(path, snippetFileText(ownSnippets()), PLAIN_FORMAT, { type: 'any' })
    toast.success(t`Snippets exported`)
  } catch (error) {
    toast.error(t`Could not export the snippets`, { description: reasonOf(error) })
  }
}
