---
name: Mood Code website design system
source: docs/specs/design/identity.pdf and docs/specs/design/website-redesign.pdf (spec desktop/0077, AC-15)
colors:
  background: '#131311'
  on-background: '#ece9e2'
  surface: '#171715'
  surface-raised: '#1f1f1c'
  on-surface-variant: '#9c988f'
  dim: '#85817a'
  outline: '#2a2926'
  signal: '#62adf2'
  warn: '#e8a84c'
  bad: '#ec6a5e'
  good: '#8cc27a'
typography:
  display:
    fontFamily: IBM Plex Sans
    fontSize: 92px
    fontWeight: '600'
    lineHeight: 1.02
    letterSpacing: -0.03em
  heading:
    fontFamily: IBM Plex Sans
    fontSize: 50px
    fontWeight: '600'
    lineHeight: 1.1
    letterSpacing: -0.025em
  lede:
    fontFamily: IBM Plex Sans
    fontSize: 17px
    fontWeight: '400'
    lineHeight: 1.6
  body:
    fontFamily: IBM Plex Sans
    fontSize: 13px
    fontWeight: '400'
    lineHeight: 1.6
  label:
    fontFamily: IBM Plex Mono
    fontSize: 11px
    fontWeight: '400'
    letterSpacing: 0.08em
rounded:
  DEFAULT: 3px
---

# Design system: the Mood Code website

The site wears the app's identity: colour belongs to the theme, shape belongs to Mood Code. The page is the Mood
theme's dark graphite, the type is IBM Plex, areas are split by hairlines, and the only ornament is the ring.

## Rules

- **Rules, not cards.** Sections and rows are split by 1px `border` lines. Nothing floats, nothing has a shadow.
- **3px corners** on buttons, inputs and tiles (`rounded-xs`). Never pills. Screenshots keep the window's own corner.
- **Ink buttons.** The main action is foreground on background (`btn-ink`); the second is a hairline outline
  (`btn-line`); the third is text only (`btn-ghost`). One ink button per group.
- **Mono says what the machine says**: section labels, numbers (01–19, Q01–Q08), file names, commands, the "Runs" list.
  Labels are uppercase mono 11px with wide tracking (`label`).
- **No decoration**: no gradients, glass, glows, sparkles or emoji. The ring glyphs are the only ornament.
- Headlines are sentences that end in a full stop, broken by hand where the design breaks them. The hero's third line
  is in `text-muted-foreground`.

## Colour

| Token | Value | Use |
| --- | --- | --- |
| `background` | `#131311` | The page |
| `foreground` | `#ece9e2` | Headlines, titles, the ink button's fill |
| `muted-foreground` | `#9c988f` | Ledes, body text, labels |
| `dim` | `#85817a` | Numbers, footnotes, the mono line under the hero |
| `border` | `#2a2926` | Every hairline |
| `surface` / `raised` | `#171715` / `#1f1f1c` | A selected column or row (the Mood Code column in Compare), button hover |
| `signal`, `warn`, `bad`, `good` | `#62adf2`, `#e8a84c`, `#ec6a5e`, `#8cc27a` | Ring states only: Working, Needs you, Failed; the dot in the m mark |

## Type

| Utility | Size (phone / tablet / desktop) | Use |
| --- | --- | --- |
| `display` | 44 / 68 / 92px, 600 | The hero headline |
| `heading` | 32 / 44 / 50px, 600 | A section's headline |
| `lede` | 16 / 17px | The line under a headline |
| `label` | 11px mono uppercase | The line above a headline, table and column heads |
| — | 14px 600 / 13px | An item's title and body |

Plex is bundled from `@fontsource/ibm-plex-sans` and `@fontsource/ibm-plex-mono` in `src/styles/fonts.css`, never
from a font CDN. The prerender preloads Plex Sans 400 and 600.

## Components

- `MoodMark`: the m from the app icon in `currentColor`, with its blue dot. Header and footer.
- `Ring`: the status ring, the same geometry as the desktop's `status-ring.tsx` (Working, Needs you, Done unread,
  Failed, Sub-thread). Working's arc only turns without `prefers-reduced-motion: reduce`.
- `Screenshot` / `LazyShot`: every product picture is a real screenshot from `scripts/shots/shots.json` (see
  [Architecture](architecture.md#screenshots)); a desktop shot gets a hairline edge (`shot-window`), a phone shot sits
  in `PhoneFrame`. Never draw the app in HTML.
- Section layout: `section` (top hairline, 80–112px of air), `wrap` (1200px column), then `label`, `heading`, `lede`
  stacked left-aligned. Lists of items are rows with a mono number in a gutter and a hairline under each.
- FAQ is a `details` accordion; the first question is open.

## Accessibility

- Every text colour passes WCAG AA on the page: foreground 15:1, muted 6.5:1, dim 4.8:1 (numbers, footnotes and the
  mono line under the hero). Do not darken `dim` below 4.5:1.
- Every control is at least 44px tall except the header's Download button (36px), which has the header row's 56px
  around it.
- The focus ring is a 2px `signal` outline.
