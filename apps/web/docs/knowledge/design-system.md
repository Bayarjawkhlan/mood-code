---
name: Mood Code website design system
source: ghostex.dev rendered locally on 2026-12-10 for layout and component shape; colors, images and copy from apps/web
colors:
  background: '#000000'
  on-background: '#ffffff'
  surface: '#0c0c0c'
  surface-container: '#161616'
  surface-glass: 'rgba(255,255,255,0.06)'
  on-surface: '#ffffff'
  on-surface-variant: '#a3a3a3'
  outline: 'rgba(255,255,255,0.12)'
  outline-variant: 'rgba(255,255,255,0.06)'
  primary: '#ff6b2c'
  on-primary: '#000000'
  primary-container: 'rgba(255,107,44,0.12)'
  secondary: '#3b82ff'
  on-secondary: '#ffffff'
  secondary-container: 'rgba(59,130,255,0.12)'
  tertiary: '#b8f53d'
  on-tertiary: '#000000'
  error: '#ff4d5e'
  on-error: '#000000'
  ring: '#3b82ff'
typography:
  display-xl:
    fontFamily: Geist Variable
    fontSize: 86px
    fontWeight: '600'
    lineHeight: 1.04
    letterSpacing: -0.045em
  headline-lg:
    fontFamily: Geist Variable
    fontSize: 54px
    fontWeight: '600'
    lineHeight: 1.08
    letterSpacing: -0.04em
  lede:
    fontFamily: Geist Variable
    fontSize: 23px
    fontWeight: '400'
    lineHeight: 1.37
    letterSpacing: -0.015em
  body:
    fontFamily: Geist Variable
    fontSize: 17px
    fontWeight: '400'
    lineHeight: 1.5
  label:
    fontFamily: Geist Variable
    fontSize: 17px
    fontWeight: '600'
    letterSpacing: -0.01em
  mono:
    fontFamily: Geist Mono Variable
    fontSize: 13px
    fontWeight: '400'
rounded:
  DEFAULT: 999px
  keycap: 18px
  card: 26px
  window: 18px
  chip-sm: 7px
spacing:
  unit: 6px
  section-gap: 100svh
  header-top: 14px
---

# Design system: the Mood Code website

Ghostex supplies the shape: one claim per screen, a live app replica under each claim, and every control a raised
glass "bubble". Mood Code supplies everything a visitor reads or recognizes: the black ground, orange, blue and lime,
the favicon mark, `hero-ground.webp`, `og.jpg`, the real app screenshots and the existing feature copy. No Ghostex
logo, image, icon or sentence carries over.

## 1. Visual Theme & Atmosphere

Ghostex reads as a quiet, airy product theater. A pale periwinkle ground (`#f4f6fb`) drifts with large blurred
aurora blobs in lavender, sky and mint. Each screen holds one short centered claim, set huge and tight, with one or
two words picked out in the accent color, and under it a working replica of the app that the visitor can poke. The
claim never competes with a second element: the replica is the proof.

The defining material is the **glass bubble**. 84 elements on the page share one recipe: a white top-left highlight
line, a cool blue inner rim on the bottom-right, a faint pink and sky inner glow, and a long soft drop shadow. It
turns plain pills, keycaps and cards into tactile objects that look pressable. So yes: the bubble is the core of the
look, more than the color, layout or type.

For Mood Code the same theater plays on black. The aurora blobs become the orange and blue glows the site already
uses (`.shot-ground`, `hero-ground.webp`), and the bubble becomes a dark glass bubble: a white-alpha highlight line,
an orange-to-blue inner rim, and a deep black drop shadow. Warm orange carries the emphasis words; blue carries focus
and selection; lime is reserved for "done" and "passing".

## 2. Color Palette & Roles

### Primary Foundation

- **Pure Black** `#000000`: page ground. Never a gradient; the glow lives in blurred layers behind content.
- **Near Black** `#0c0c0c`: window chrome and replica surfaces.
- **Raised Graphite** `#161616`: selected rows, inputs, the inside of a window sidebar.
- **Glass Film** `rgba(255,255,255,0.06)` over a 150° gradient of `0.10 → 0.04 → 0.07` white: the bubble fill.

### Accent & Interactive

- **Mood Orange** `#ff6b2c`: emphasis words in headlines, the primary call to action, the selected tab marker, the
  orange half of the aurora. Ghostex uses Deep Sapphire `#2858b8` here.
- **Signal Blue** `#3b82ff`: focus ring, selected glass card (2.5px ring plus an 8px 12% halo), links, the blue half of
  the aurora.
- **Lime** `#b8f53d`: success states only: "48 tests pass", "done", a paired device.

### Typography & Text Hierarchy

- **White** `#ffffff`: headlines and labels.
- **Ash** `#a3a3a3`: ledes, captions, platform lists (Ghostex: `#4a5366` on light).
- **Dim** `rgba(255,255,255,0.4)`: timestamps, hint rows inside replicas.

### Functional States

- Success: Lime `#b8f53d`. Error: Coral Red `#ff4d5e`. Working: Signal Blue with a pulsing dot. Hover/press states are
  motion and shadow, not color (see §4).

## 3. Typography Rules

### Hierarchy & Weights

Ghostex and Mood Code already share Geist and Geist Mono, so only the scale changes.

| Role | Size (desktop / phone) | Weight | Tracking | Line height |
| --- | --- | --- | --- | --- |
| Hero claim | 86px / 44px | 600 | -0.045em | 1.04 |
| Section claim | 54px / 36px | 600 | -0.04em | 1.08 |
| Sub-claim under a claim | 40px / 28px | 600 | -0.035em | 1.1 |
| Lede | 23px / 18px | 400 | -0.015em | 1.37 |
| Bubble label | 17px | 600 | -0.01em | 1 |
| Replica UI text | 12–14px | 400–500 | normal | 1.4 |
| Code, shortcuts, URLs | Geist Mono 12–13px | 400 | normal | 1.5 |

### Spacing Principles

- Claims break into two balanced lines by hand (`The best all-in-one / native agents workspace.`), never left to wrap.
- One word per claim takes the accent: orange on Mood Code. Ghostex animates these words with a soft
  left-to-right shimmer as they enter; keep it, behind `prefers-reduced-motion`.
- No eyebrows above claims. Ghostex drops the small mono label the current site uses; the claim stands alone.

## 4. Component Stylings

### The glass bubble (core recipe)

Observed on Ghostex (light):

```css
background:
  radial-gradient(130% 90% at 0% 0%, rgb(255 255 255 / 0.5), transparent 46%),
  linear-gradient(150deg, rgb(255 255 255 / 0.86), rgb(255 255 255 / 0.6) 52%, rgb(255 255 255 / 0.74));
box-shadow:
  inset 1.5px 1.5px 0 #fff,
  inset -1px -1px 0 rgb(118 146 226 / 0.3),
  inset 3px 3px 3px -2px rgb(255 150 205 / 0.3),
  inset -3px -3px 3px -2px rgb(110 185 255 / 0.45),
  0 10px 24px -10px rgb(24 40 96 / 0.22),
  0 24px 50px -24px rgb(24 40 96 / 0.14);
```

Mood Code (dark) translation:

```css
background:
  radial-gradient(130% 90% at 0% 0%, rgb(255 255 255 / 0.12), transparent 46%),
  linear-gradient(150deg, rgb(255 255 255 / 0.10), rgb(255 255 255 / 0.04) 52%, rgb(255 255 255 / 0.07));
box-shadow:
  inset 1px 1px 0 rgb(255 255 255 / 0.22),
  inset -1px -1px 0 rgb(59 130 255 / 0.25),
  inset 3px 3px 3px -2px rgb(255 107 44 / 0.22),
  inset -3px -3px 3px -2px rgb(59 130 255 / 0.30),
  0 10px 24px -10px rgb(0 0 0 / 0.7),
  0 24px 50px -24px rgb(0 0 0 / 0.6);
```

Selected: add `0 0 0 2.5px var(--blue), 0 0 0 8px rgb(59 130 255 / 0.12)`. Pressed: drop 1px and lose the outer
shadow. One recipe, many sizes: pill buttons (54px tall, 26px side padding), keycaps (64px square, 18px radius, plus a
3px flat bottom shadow so they read as keys), feature tiles (48px tall, 12px radius), account cards (26px radius,
22–24px padding).

### Buttons

- **Primary** (Download): solid pill, 54px tall, label 17px/600 with a leading download icon. Ghostex fills it with a
  three-stop sapphire gradient, a 1px white inner top line and a tinted glow below. Mood Code: orange `#ff6b2c → #f05a1a`
  with black text and an orange glow `0 14px 30px -10px rgb(255 107 44 / 0.6)`.
- **Glass** (Star on GitHub): the bubble recipe, white text, GitHub mark.
- **Video**: no fill; a 30px solid round play bubble on the left, then the label.
- Under the row: platform names in Ash, plain text, wide gaps (`macOS  Windows  Linux  Android  iOS`).

### Cards & app replicas

- **App window**: a real screenshot (see [Architecture](architecture.md#screenshots)) with a hairline ring
  `rgb(255 255 255 / 0.08)`, inside a glass bezel 6–10px wide whose radius is the window's plus the padding. Phone
  shots sit in the CSS iPhone frame, whose bezel is the same glass.
- **Floating callout bubbles** sit outside the window edge and point at a region with a thin line: "Worktrees",
  "Spaces", "Remote machines". They label a feature without a paragraph.
- **Account / device cards**: glass, icon left, title 17px/600, meta in Ash, a percentage or a lime "2 working" pill
  right, and a thin progress bar underneath.

### Navigation

- A floating glass header pill, 14px from the top, ~1100px wide, centered, about 44px tall: logo and name left, three
  quiet links with small icons right. It stays fixed and the page scrolls under it. Mood Code: favicon mark plus
  "Mood Code" left; Features, Mobile, GitHub right.
- On phones the links collapse to icon-only bubbles inside the same pill.

### Inputs & Forms

- The only input is the replica's composer: 14px radius glass field, placeholder in Dim, a round blue send bubble at
  the right. A search replica uses the same field with highlighted matches in `rgb(59 130 255 / 0.15)`.

### Domain-specific components

- **Keycap pairs** (`⌥ G`, `⌘ K`) floating beside a replica, with a caption under them, to teach one shortcut per
  section.
- **Logo grid**: a square grid of 64px glass tiles holding agent logos ("20+ agents in 1 app"). Mood Code would show its
  own `AgentLogo` set.
- **Agent relay row**: round glass avatars on a dotted line, the active one with a blue ring; used for hand-off and
  orchestration stories.
- **"Try it" strip** under the hero replica: small blue key pills followed by a verb (`Type a message, then Enter`,
  `⌥G flip to terminal`), ending in "Replay intro".

## 5. Layout Principles

### Grid & Structure

- Content column ~1100px for the header and claims; replicas up to ~1240px.
- Every section is one screen: claim centered at the top third, replica below. A few sections flip to a two-column
  split (phone on the left, claim on the right) for the mobile story.
- The page ends on a giant logo lockup, the hero claim repeated, the two buttons, and a monospace domain line, then a
  thin footer row.

### Whitespace Strategy

- Base unit 6px (12, 18, 24, 48, 78 appear most). Section rhythm is the viewport, not a fixed margin.
- Claims get ~80px of air above the replica. Replicas bleed slightly past the column on wide screens.

### Alignment & Visual Balance

- Center alignment everywhere except the two-column phone sections.
- Visual weight sits low: a short claim on top, a large replica under it.

### Responsive Behavior & Touch

- Mobile-first collapse: the claim drops to 44px and stacks to three or four lines; buttons stack full-width at 54px
  tall; the hero window switches to its narrow crop.
- Every bubble is at least 44px tall.

## 6. In the code

Everything above lives in `src/styles/globals.css`. Use these names; do not restyle a control by hand.

| Utility or class | What it is |
| --- | --- |
| `glass` | The bubble recipe from §4. Selected (`aria-current="page"`, `aria-selected="true"`, `data-selected`, an open `details`) adds the blue ring; links and buttons get hover and pressed states. Set the radius yourself. |
| `glass-card` | Glass, 26px radius, 22–24px padding |
| `glass-frame` | The bezel around a screenshot |
| `keycap` | A 56–64px glass key with the flat bottom shadow |
| `btn-primary`, `btn-secondary` | The orange pill and the glass pill; add `btn-lg` for the 54px size |
| `claim-hero`, `claim`, `lede` | The type scale of §3 |
| `accent` | The one orange word of a claim, with its shimmer |
| `screen` | A section one screen tall |
| `shot-ground` | The orange and blue glow behind a window |

Components: `FeatureScreen` (claim, lede, window, `Callout`s and a `Keys` pair), `LazyShot` (a screenshot that mounts
only when it scrolls near, holding its exact box until then), `CtaActions` and `SiteClaim` (the hero's buttons and
claim, repeated at the end of the page).

Rules that keep it accessible:

- Motion (the enter animation, the shimmer, the Inbox deal and the phone rise) only runs without
  `prefers-reduced-motion: reduce`; at rest every element shows its finished state.
- Text on glass is white or Ash (`#a3a3a3`), both above 7:1 on the darkest and lightest glass.
- Every control is at least 44px tall; on phones the header links are 44px icon bubbles with a hidden label.
