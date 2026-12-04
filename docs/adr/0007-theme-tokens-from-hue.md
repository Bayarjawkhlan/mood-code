# 0007. Theme colours derived from one hue

- Date: 2026-12-04
- Status: Superseded by [0008](0008-single-fixed-theme.md)

## Context

Users should pick from many colour themes, as in T3 Code, in light and dark, and the editor must follow.

## Decision

All shadcn tokens and `--code-*` syntax colours are `oklch()` values computed from `--theme-hue`, `--theme-tint` and
`--theme-accent` on `:root`. A theme sets only those three. The CodeMirror theme reads the same variables.

## Why

Fourteen themes cost fourteen lines of CSS, every theme works in light and dark automatically, and adding one never
touches a component.

## Cost

Themes differ only in hue and saturation. A theme with its own hand-tuned palette would need its own full token block.
