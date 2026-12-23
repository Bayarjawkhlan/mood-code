import type { syntaxTree } from '@codemirror/language'
import type { Text } from '@codemirror/state'
import type { SymbolKind } from '@/lib/ipc'
import type { CodeSymbol } from './types'

type Tree = ReturnType<typeof syntaxTree>

type SyntaxNode = Tree['topNode']

type Rule = { kind: SymbolKind; name: ReadonlyArray<string>; isTopOnly?: true; isShown?: (node: SyntaxNode) => boolean }

const FUNCTION_VALUES = ['ArrowFunction', 'FunctionExpression', 'ClassExpression']

const holdsFunction = (node: SyntaxNode) => FUNCTION_VALUES.some((name) => node.getChild(name) !== null)

const isFunctionProperty = (node: SyntaxNode) => holdsFunction(node) || node.getChild('ParamList') !== null

const holdsBlock = (node: SyntaxNode) =>
  ['Object', 'Array', 'BlockMapping', 'BlockSequence'].some((name) => node.getChild(name) !== null)

// Node names of the CodeMirror grammars. A name is the first of the listed nodes inside, in document order.
const RULES: Record<string, Rule | ReadonlyArray<Rule>> = {
  ClassDeclaration: {
    kind: 'class',
    name: ['VariableDefinition', 'TypeDefinition', 'Definition', 'ClassName', 'Name', 'Identifier']
  },
  InterfaceDeclaration: { kind: 'interface', name: ['TypeDefinition', 'Definition', 'Name'] },
  EnumDeclaration: { kind: 'enum', name: ['TypeDefinition', 'Definition', 'Name'] },
  TypeAliasDeclaration: { kind: 'type', name: ['TypeDefinition'] },
  NamespaceDeclaration: { kind: 'module', name: ['VariableDefinition'] },
  FunctionDeclaration: { kind: 'function', name: ['VariableDefinition', 'Definition'] },
  VariableDeclaration: [
    { kind: 'function', name: ['VariableDefinition'], isShown: holdsFunction },
    { kind: 'variable', name: ['VariableDefinition'], isTopOnly: true }
  ],
  MethodDeclaration: {
    kind: 'method',
    name: ['PropertyDefinition', 'PrivatePropertyDefinition', 'Definition', 'Name']
  },
  ConstructorDeclaration: { kind: 'method', name: ['Definition'] },
  PropertyDeclaration: { kind: 'variable', name: ['PropertyDefinition', 'PrivatePropertyDefinition', 'VariableName'] },
  FieldDeclaration: { kind: 'variable', name: ['Definition', 'FieldIdentifier'] },
  Property: [
    { kind: 'method', name: ['PropertyDefinition'], isShown: isFunctionProperty },
    { kind: 'variable', name: ['PropertyName'], isShown: holdsBlock },
    { kind: 'variable', name: ['PropertyName'], isTopOnly: true }
  ],
  TraitDeclaration: { kind: 'interface', name: ['Name'] },
  ClassDefinition: { kind: 'class', name: ['VariableName'] },
  FunctionDefinition: {
    kind: 'function',
    name: ['VariableName', 'ScopedIdentifier', 'Identifier', 'FieldIdentifier', 'Name']
  },
  AssignStatement: { kind: 'variable', name: ['VariableName'], isTopOnly: true },
  FunctionItem: { kind: 'function', name: ['BoundIdentifier'] },
  StructItem: { kind: 'class', name: ['TypeIdentifier'] },
  UnionItem: { kind: 'class', name: ['TypeIdentifier'] },
  EnumItem: { kind: 'enum', name: ['TypeIdentifier'] },
  TraitItem: { kind: 'interface', name: ['TypeIdentifier'] },
  TypeItem: { kind: 'type', name: ['TypeIdentifier'] },
  ModItem: { kind: 'module', name: ['BoundIdentifier'] },
  ConstItem: { kind: 'variable', name: ['BoundIdentifier'] },
  StaticItem: { kind: 'variable', name: ['BoundIdentifier'] },
  MacroDefinition: { kind: 'function', name: ['Identifier'] },
  ImplItem: { kind: 'implementation', name: [] },
  FunctionDecl: { kind: 'function', name: ['DefName'] },
  MethodDecl: { kind: 'method', name: ['FieldName'] },
  TypeSpec: { kind: 'type', name: ['DefName'] },
  ConstSpec: { kind: 'variable', name: ['DefName'], isTopOnly: true },
  VarSpec: { kind: 'variable', name: ['DefName'], isTopOnly: true },
  ClassSpecifier: {
    kind: 'class',
    name: ['TypeIdentifier'],
    isShown: (node) => node.getChild('FieldDeclarationList') !== null
  },
  StructSpecifier: {
    kind: 'class',
    name: ['TypeIdentifier'],
    isShown: (node) => node.getChild('FieldDeclarationList') !== null
  },
  EnumSpecifier: { kind: 'enum', name: ['TypeIdentifier'] },
  NamespaceDefinition: { kind: 'module', name: ['NamespaceIdentifier', 'Identifier'] },
  RuleSet: { kind: 'selector', name: [] },
  MediaStatement: { kind: 'selector', name: [] },
  SupportsStatement: { kind: 'selector', name: [] },
  AtRule: { kind: 'selector', name: [] },
  KeyframesStatement: { kind: 'selector', name: ['KeyframeName'] },
  Pair: {
    kind: 'variable',
    name: ['Key'],
    isShown: (node) => holdsBlock(node) || (node.parent?.parent?.name ?? '') === 'Document'
  }
}

// Where a declared name never is: what a function takes, does and gives back.
const BODIES = new Set([
  'Block',
  'ParamList',
  'ParameterList',
  'FormalParameters',
  'Parameters',
  'TypeParamList',
  'CompoundStatement',
  'ClassBody',
  'FieldDeclarationList',
  'DeclarationList',
  'Decorator',
  'Modifiers',
  'Annotation'
])

const MAX_NAME = 120

const nameNode = (node: SyntaxNode, names: ReadonlyArray<string>): SyntaxNode | null => {
  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (names.includes(child.name)) return child
    if (BODIES.has(child.name)) continue
    const inside = child.firstChild ? nameNode(child, names) : null
    if (inside) return inside
  }
  return null
}

const HEADING = /^(?:ATXHeading|SetextHeading)(\d)$/

const cleaned = (text: string) => {
  const line = text.replace(/\s+/g, ' ').trim()
  return line.length > MAX_NAME ? `${line.slice(0, MAX_NAME)}…` : line
}

// A rule without a name of its own is called by all of its text before the body.
const headOf = (doc: Text, node: SyntaxNode) => {
  const body = node.getChild('Block') ?? node.getChild('DeclarationList') ?? node.lastChild
  const to = body && body.from > node.from ? body.from : node.to
  const text = doc.sliceString(node.from, Math.min(to, node.from + 1_000))
  return { from: node.from, to: node.from + text.trimEnd().length, name: cleaned(text) }
}

const symbolOf = (doc: Text, node: SyntaxNode, isTop: boolean): Omit<CodeSymbol, 'children'> | null => {
  const rules = RULES[node.name]
  if (!rules) return null
  for (const rule of 'kind' in rules ? [rules] : rules) {
    if (rule.isTopOnly && !isTop) continue
    if (rule.isShown?.(node) === false) continue
    const { from, to } = node
    if (rule.name.length === 0) {
      const head = headOf(doc, node)
      return head.name ? { kind: rule.kind, name: head.name, from, to, nameFrom: head.from, nameTo: head.to } : null
    }
    const name = nameNode(node, rule.name)
    if (!name) continue
    const text = cleaned(doc.sliceString(name.from, name.to)).replace(/^"(.*)"$/, '$1')
    if (text) return { kind: rule.kind, name: text, from, to, nameFrom: name.from, nameTo: name.to }
  }
  return null
}

const headings = (doc: Text, tree: Tree): Array<CodeSymbol> => {
  type Open = CodeSymbol & { level: number; children: Array<CodeSymbol> }
  const top: Array<CodeSymbol> = []
  const open: Array<Open> = []
  const close = (level: number, at: number) => {
    while (open.length > 0 && (open.at(-1)?.level ?? 0) >= level) {
      const last = open.pop()
      if (last) last.to = Math.max(at, last.nameTo)
    }
  }
  tree.iterate({
    enter: (node) => {
      const level = Number(HEADING.exec(node.name)?.[1] ?? 0)
      if (level === 0) return
      const text = doc.sliceString(node.from, node.to)
      const name = cleaned(text.replace(/^#+\s*|\s*#*\s*$/g, '').replace(/\n[=-]+$/, ''))
      close(level, node.from - 1)
      if (!name) return
      const { from, to } = node
      const symbol: Open = { kind: 'heading', name, from, to, nameFrom: from, nameTo: to, level, children: [] }
      ;(open.at(-1)?.children ?? top).push(symbol)
      open.push(symbol)
    }
  })
  close(0, doc.length)
  return top
}

const sorted = (symbols: Array<CodeSymbol>): Array<CodeSymbol> =>
  symbols
    .map((symbol) => {
      const children = sorted([...symbol.children])
      const isMember = symbol.kind === 'class' || symbol.kind === 'interface' || symbol.kind === 'implementation'
      return isMember
        ? {
            ...symbol,
            children: children.map((child) =>
              child.kind === 'function' ? { ...child, kind: 'method' as const } : child
            )
          }
        : { ...symbol, children }
    })
    .toSorted((a, b) => a.from - b.from)

export const symbolsInTree = (doc: Text, tree: Tree): Array<CodeSymbol> => {
  const found = headings(doc, tree)
  if (found.length > 0) return found
  const top: Array<CodeSymbol> = []
  type Level = { node: SyntaxNode; into: Array<CodeSymbol>; isTop: boolean }
  const levels: Array<Level> = [{ node: tree.topNode, into: top, isTop: true }]
  for (let level = levels.pop(); level; level = levels.pop()) {
    const { node, into, isTop } = level
    const inner: Array<Level> = []
    for (let child = node.firstChild; child; child = child.nextSibling) {
      const symbol = symbolOf(doc, child, isTop)
      if (!symbol) {
        if (child.firstChild) inner.push({ node: child, into, isTop })
        continue
      }
      const children: Array<CodeSymbol> = []
      into.push({ ...symbol, children })
      if (child.firstChild) inner.push({ node: child, into: children, isTop: false })
    }
    levels.push(...inner.reverse())
  }
  return sorted(top)
}
