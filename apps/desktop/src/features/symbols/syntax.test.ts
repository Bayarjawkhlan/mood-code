import { LanguageDescription, ensureSyntaxTree } from '@codemirror/language'
import { languages } from '@codemirror/language-data'
import { EditorState } from '@codemirror/state'
import { expect, test } from 'vitest'
import { symbolsInTree } from './syntax'
import type { CodeSymbol } from './types'

const outline = async (path: string, text: string) => {
  const state = EditorState.create({
    doc: text,
    extensions: (await LanguageDescription.matchFilename(languages, path)?.load()) ?? []
  })
  const tree = ensureSyntaxTree(state, state.doc.length, 5_000)
  if (!tree) throw new Error('no tree')
  const lines = (symbols: ReadonlyArray<CodeSymbol>, depth: number): Array<string> =>
    symbols.flatMap((symbol) => [
      `${'  '.repeat(depth)}${symbol.kind} ${symbol.name}`,
      ...lines(symbol.children, depth + 1)
    ])
  return lines(symbolsInTree(state.doc, tree), 0)
}

test('TypeScript', async () => {
  const text = `export const LIMIT = 3
export default class Cart<T> extends Base {
  #items: Array<T> = []
  constructor(private api: Api) { super() }
  async add(item: T) { const local = () => 1; return local }
}
export type Price = { value: number }
export interface Row { id: string }
enum Kind { A }
export const useCart = () => {
  const x = 1
  const handle = async () => {}
  function inner() {}
}
const api = { load() {}, save: async () => {}, name: 1 }
`
  expect(await outline('a.ts', text)).toEqual([
    'variable LIMIT',
    'class Cart',
    '  variable #items',
    '  method constructor',
    '  method add',
    '    function local',
    'type Price',
    'interface Row',
    'enum Kind',
    'function useCart',
    '  function handle',
    '  function inner',
    'variable api',
    '  method load',
    '  method save'
  ])
})

test('Rust, Python and Go', async () => {
  const rust = `pub struct Cart<'a> { name: &'a str }
impl<'a> Display for Cart<'a> {
    fn fmt(&self) -> bool { true }
}
mod tests { fn one() {} }
const LIMIT: usize = 3;
`
  expect(await outline('a.rs', rust)).toEqual([
    'class Cart',
    '  variable name',
    "implementation impl<'a> Display for Cart<'a>",
    '  method fmt',
    'module tests',
    '  function one',
    'variable LIMIT'
  ])
  const python =
    'LIMIT = 3\n@dataclass\nclass Cart:\n    def add(self, x=1):\n        y = 2\n\nasync def main():\n    pass\n'
  expect(await outline('a.py', python)).toEqual(['variable LIMIT', 'class Cart', '  method add', 'function main'])
  const go = 'package a\ntype Cart struct { n int }\nfunc (c *Cart) Add(x int) error { return nil }\nfunc main() {}\n'
  expect(await outline('a.go', go)).toEqual(['type Cart', 'method Add', 'function main'])
})

test('Java, C++ and PHP', async () => {
  const java =
    'public class A {\n  private int n = 1;\n  A(int x) {}\n  public List<String> names(int a) { return null; }\n}\n'
  expect(await outline('A.java', java)).toEqual(['class A', '  variable n', '  method A', '  method names'])
  const cpp =
    'namespace shop {\nclass Cart { public: int add(int a) { return a; } };\n}\nint Cart::add(int a) { return 1; }\nint main() { return 0; }\n'
  expect(await outline('a.cpp', cpp)).toEqual([
    'module shop',
    '  class Cart',
    '    method add',
    'function Cart::add',
    'function main'
  ])
  const php = '<?php\nclass Cart { public function add($a) {} }\nfunction main() {}\n'
  expect(await outline('a.php', php)).toEqual(['class Cart', '  method add', 'function main'])
})

test('CSS, JSON, YAML and Markdown', async () => {
  expect(await outline('a.css', '.a,\n.b { color: red }\n@media (min-width: 1px) { .c { top: 0 } }\n')).toEqual([
    'selector .a, .b',
    'selector @media (min-width: 1px)',
    '  selector .c'
  ])
  expect(await outline('a.json', '{ "name": "x", "scripts": { "build": "y", "deep": { "a": 1 } } }')).toEqual([
    'variable name',
    'variable scripts',
    '  variable deep'
  ])
  expect(await outline('a.yaml', 'on: push\njobs:\n  test:\n    steps: 1\n')).toEqual([
    'variable on',
    'variable jobs',
    '  variable test'
  ])
  expect(await outline('a.md', '# One\n\ntext\n\n### Deep\n\n## Two ##\n\nThree\n=====\n')).toEqual([
    'heading One',
    '  heading Deep',
    '  heading Two',
    'heading Three'
  ])
})
