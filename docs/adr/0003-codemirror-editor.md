# 0003. CodeMirror 6 for the editor

- Date: 2026-12-04
- Status: Accepted

## Context

The editor should feel like Zed: fast, minimal, keyboard first. Developers now read and touch up code more than they
write it, so a full IDE engine is not needed.

## Decision

CodeMirror 6 with one `EditorView` and one `EditorState` per open tab. Grammars load on demand from
`@codemirror/language-data`. Language intelligence comes later from language servers hosted by Rust.

## Why

- Much lighter than Monaco, modular, and easy to theme from CSS variables.
- Per-tab `EditorState` keeps undo history and selection when switching tabs.
- LSP features can be added as CodeMirror extensions without changing the editor.

## Cost

No built-in IntelliSense: diagnostics, hover and completion depend on the planned LSP host.
