import * as React from "react"
import {
  createHighlighterCore,
  type GrammarState,
  type HighlighterCore,
  type ThemedToken,
  type ThemeRegistration,
} from "shiki/core"
import { createJavaScriptRegexEngine } from "shiki/engine/javascript"

// Add the languages you need. Each one loads the first time it is used.
const languages = {
  bash: () => import("shiki/langs/shellscript.mjs"),
  css: () => import("shiki/langs/css.mjs"),
  diff: () => import("shiki/langs/diff.mjs"),
  html: () => import("shiki/langs/html.mjs"),
  javascript: () => import("shiki/langs/javascript.mjs"),
  json: () => import("shiki/langs/json.mjs"),
  jsx: () => import("shiki/langs/jsx.mjs"),
  markdown: () => import("shiki/langs/markdown.mjs"),
  python: () => import("shiki/langs/python.mjs"),
  rust: () => import("shiki/langs/rust.mjs"),
  sql: () => import("shiki/langs/sql.mjs"),
  toml: () => import("shiki/langs/toml.mjs"),
  tsx: () => import("shiki/langs/tsx.mjs"),
  typescript: () => import("shiki/langs/typescript.mjs"),
  yaml: () => import("shiki/langs/yaml.mjs"),
}

const aliases: Record<string, keyof typeof languages> = {
  js: "javascript",
  md: "markdown",
  py: "python",
  rs: "rust",
  sh: "bash",
  shell: "bash",
  shellscript: "bash",
  ts: "typescript",
  yml: "yaml",
  zsh: "bash",
}

// Colours are the `--code-*` tokens in globals.css, so chat code matches the editor.
const code = (token: string) => `var(--code-${token})`

const THEME_NAME = "mood-dark"

const theme: ThemeRegistration = {
  name: THEME_NAME,
  type: "dark",
  colors: {
    "editor.foreground": "var(--foreground)",
    "editor.background": "var(--background)",
    "terminal.ansiBlack": "var(--ansi-black)",
    "terminal.ansiRed": "var(--ansi-red)",
    "terminal.ansiGreen": "var(--ansi-green)",
    "terminal.ansiYellow": "var(--ansi-yellow)",
    "terminal.ansiBlue": "var(--ansi-blue)",
    "terminal.ansiMagenta": "var(--ansi-magenta)",
    "terminal.ansiCyan": "var(--ansi-cyan)",
    "terminal.ansiWhite": "var(--ansi-white)",
    "terminal.ansiBrightBlack": "var(--ansi-bright-black)",
    "terminal.ansiBrightRed": "var(--ansi-bright-red)",
    "terminal.ansiBrightGreen": "var(--ansi-bright-green)",
    "terminal.ansiBrightYellow": "var(--ansi-bright-yellow)",
    "terminal.ansiBrightBlue": "var(--ansi-bright-blue)",
    "terminal.ansiBrightMagenta": "var(--ansi-bright-magenta)",
    "terminal.ansiBrightCyan": "var(--ansi-bright-cyan)",
    "terminal.ansiBrightWhite": "var(--ansi-bright-white)",
  },
  tokenColors: [
    {
      scope: [
        "variable",
        "entity.name.tag",
        "support.type.property-name",
        "punctuation.support.type.property-name",
        "meta.object-literal.key",
      ],
      settings: { foreground: code("variable") },
    },
    {
      scope: ["variable.language", "variable.parameter.function.language.special"],
      settings: { foreground: code("type") },
    },
    {
      scope: ["punctuation", "meta.brace"],
      settings: { foreground: code("punctuation") },
    },
    {
      scope: ["keyword", "storage", "keyword.operator.new", "keyword.operator.expression", "keyword.operator.word"],
      settings: { foreground: code("keyword") },
    },
    {
      scope: ["keyword.operator", "keyword.operator.assignment"],
      settings: { foreground: code("operator") },
    },
    {
      scope: [
        "keyword.operator.arithmetic",
        "keyword.operator.math",
        "keyword.operator.comparison",
        "keyword.operator.relational",
        "keyword.operator.logical",
        "keyword.operator.bitwise",
        "keyword.operator.increment",
        "keyword.operator.decrement",
      ],
      settings: { foreground: code("support") },
    },
    {
      scope: ["string", "punctuation.definition.string", "markup.inline.raw", "markup.fenced_code"],
      settings: { foreground: code("string") },
    },
    {
      scope: ["string.regexp", "constant.character.escape", "markup.underline.link"],
      settings: { foreground: code("support") },
    },
    {
      scope: ["punctuation.definition.template-expression", "punctuation.section.embedded"],
      settings: { foreground: code("keyword") },
    },
    {
      scope: ["constant", "keyword.other.unit", "support.constant"],
      settings: { foreground: code("number") },
    },
    {
      scope: ["entity.name.function", "variable.function", "meta.function-call.generic", "string.other.link"],
      settings: { foreground: code("function") },
    },
    {
      scope: ["support.function"],
      settings: { foreground: code("support") },
    },
    {
      scope: [
        "entity.name.type",
        "entity.name.class",
        "entity.name.namespace",
        "entity.other.inherited-class",
        "support.type",
        "support.class",
      ],
      settings: { foreground: code("type") },
    },
    {
      scope: ["entity.other.attribute-name", "meta.attribute", "meta.decorator"],
      settings: { foreground: code("attribute") },
    },
    {
      scope: ["comment", "punctuation.definition.comment", "string.quoted.docstring"],
      settings: { foreground: code("comment"), fontStyle: "italic" },
    },
    {
      scope: ["markup.heading", "entity.name.section"],
      settings: { foreground: code("variable"), fontStyle: "bold" },
    },
    {
      scope: ["markup.bold"],
      settings: { foreground: code("number"), fontStyle: "bold" },
    },
    {
      scope: ["markup.italic"],
      settings: { foreground: code("keyword"), fontStyle: "italic" },
    },
    {
      scope: ["markup.quote"],
      settings: { foreground: code("comment"), fontStyle: "italic" },
    },
    {
      scope: ["markup.strikethrough"],
      settings: { fontStyle: "strikethrough" },
    },
  ],
}

const ITALIC = 1
const BOLD = 2
const UNDERLINE = 4
const STRIKETHROUGH = 8

const tokenStyle = (token: ThemedToken): React.CSSProperties => {
  const fontStyle = token.fontStyle ?? 0
  const decorations = [fontStyle & UNDERLINE ? "underline" : "", fontStyle & STRIKETHROUGH ? "line-through" : ""]
  return {
    color: token.color,
    fontStyle: fontStyle & ITALIC ? "italic" : undefined,
    fontWeight: fontStyle & BOLD ? "bold" : undefined,
    textDecoration: decorations.filter(Boolean).join(" ") || undefined,
  }
}

let highlighter: Promise<HighlighterCore> | undefined

function getHighlighter() {
  highlighter ??= createHighlighterCore({
    themes: [theme],
    langs: [],
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  })

  return highlighter
}

function getLanguage(language: string) {
  const name = language.toLowerCase()

  if (name === "ansi") {
    return name
  }

  if (name in languages) {
    return name as keyof typeof languages
  }

  return aliases[name] ?? null
}

// Loads a language and returns a highlighter for it, or null for a language
// that is not listed.
export async function loadHighlighter(language: string) {
  const lang = getLanguage(language)

  if (!lang) {
    return null
  }

  const shiki = await getHighlighter()

  if (lang !== "ansi" && !shiki.getLoadedLanguages().includes(lang)) {
    await shiki.loadLanguage(languages[lang])
  }

  return {
    // Returns one React node per line, and the grammar state after the last
    // line. Pass that state back to continue where the code left off.
    highlight(code: string, state?: GrammarState) {
      const tokenize = (text: string) =>
        shiki.codeToTokens(text, {
          lang,
          theme: THEME_NAME,
          grammarState: state,
        }).tokens

      // ANSI has no grammar state, so each line is tokenized on its own and
      // gets the same colors whether it arrives in one piece or streams.
      const tokens =
        lang === "ansi"
          ? code.split("\n").flatMap((line) => tokenize(line))
          : tokenize(code)

      return {
        lines: tokens.map((line) =>
          line.map((token, index) => (
            <span key={index} style={tokenStyle(token)}>
              {token.content}
            </span>
          ))
        ),
        state: shiki.getLastGrammarState(tokens),
      }
    },
  }
}

// Returns one React node per line, or null for a language that is not listed.
export async function highlightCode(code: string, language: string) {
  const highlighter = await loadHighlighter(language)

  return highlighter ? highlighter.highlight(code).lines : null
}
