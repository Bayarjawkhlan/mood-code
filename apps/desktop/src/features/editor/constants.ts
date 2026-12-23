import type { TagStyle } from '@codemirror/language'
import { tags } from '@lezer/highlight'

export const MAX_BOOKMARKED_FILES = 200
export const MAX_CLOSED_TABS = 20

export const MAX_RECENT_FILES = 50

export const MAX_EDITOR_GROUPS = 2

// The choice that turns a language off; every other choice is a language's name.
// Past these the editor gives up colours, language help and wrapping, so typing and scrolling stay quick.
export const LARGE_TEXT = 2 * 1024 * 1024
export const LONG_LINE = 20_000

export const PLAIN_TEXT = 'plain'

export const ENCODINGS = [
  { id: 'utf8', label: 'UTF-8' },
  { id: 'utf8Bom', label: 'UTF-8 BOM' },
  { id: 'utf16Le', label: 'UTF-16 LE' },
  { id: 'utf16Be', label: 'UTF-16 BE' }
] as const

export const READ_ONLY_ENCODINGS = [
  { id: 'iso-8859-1', label: 'Latin-1 (ISO 8859-1)' },
  { id: 'windows-1252', label: 'Windows-1252' },
  { id: 'iso-8859-15', label: 'Latin-9 (ISO 8859-15)' },
  { id: 'macintosh', label: 'Mac Roman' },
  { id: 'iso-8859-2', label: 'Latin-2 (ISO 8859-2)' },
  { id: 'windows-1250', label: 'Windows-1250' },
  { id: 'windows-1251', label: 'Windows-1251' },
  { id: 'koi8-r', label: 'KOI8-R' },
  { id: 'ibm866', label: 'CP 866' },
  { id: 'windows-1253', label: 'Windows-1253' },
  { id: 'windows-1254', label: 'Windows-1254' },
  { id: 'windows-1255', label: 'Windows-1255' },
  { id: 'windows-1256', label: 'Windows-1256' },
  { id: 'shift_jis', label: 'Shift JIS' },
  { id: 'euc-jp', label: 'EUC-JP' },
  { id: 'iso-2022-jp', label: 'ISO-2022-JP' },
  { id: 'gb18030', label: 'GB 18030' },
  { id: 'big5', label: 'Big5' },
  { id: 'euc-kr', label: 'EUC-KR' },
  { id: 'utf-16le', label: 'UTF-16 LE' },
  { id: 'utf-16be', label: 'UTF-16 BE' }
] as const

export const codeTokenStyles: Array<TagStyle> = [
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: 'var(--code-comment)',
    fontStyle: 'italic'
  },
  {
    tag: [
      tags.keyword,
      tags.controlKeyword,
      tags.moduleKeyword,
      tags.operatorKeyword,
      tags.definitionKeyword,
      tags.modifier
    ],
    color: 'var(--code-keyword)'
  },
  { tag: [tags.string, tags.special(tags.string), tags.character, tags.docString], color: 'var(--code-string)' },
  { tag: [tags.regexp, tags.escape], color: 'var(--code-support)' },
  { tag: [tags.number, tags.integer, tags.float, tags.bool, tags.null, tags.atom], color: 'var(--code-number)' },
  { tag: [tags.constant(tags.variableName), tags.unit], color: 'var(--code-number)' },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName), tags.macroName],
    color: 'var(--code-function)'
  },
  {
    tag: [tags.standard(tags.variableName), tags.standard(tags.function(tags.variableName))],
    color: 'var(--code-support)'
  },
  { tag: [tags.typeName, tags.className, tags.namespace, tags.self, tags.labelName], color: 'var(--code-type)' },
  { tag: [tags.variableName, tags.propertyName, tags.tagName, tags.invalid], color: 'var(--code-variable)' },
  { tag: [tags.attributeName], color: 'var(--code-attribute)' },
  { tag: [tags.operator, tags.derefOperator, tags.definitionOperator], color: 'var(--code-operator)' },
  {
    tag: [tags.arithmeticOperator, tags.compareOperator, tags.logicOperator, tags.bitwiseOperator, tags.updateOperator],
    color: 'var(--code-support)'
  },
  { tag: [tags.punctuation, tags.separator, tags.bracket], color: 'var(--code-punctuation)' }
]
