# 0017. Project icons: colours, short names and icon detection

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

Every project gets a colour from a palette of twelve and a short name of one to three letters, both editable in
Settings → Projects next to the name. When a project is added, the app looks through its folder for a favicon, an
app icon or a logo and uses the best one it finds; without one, the project shows its short name on its colour.
Settings can detect the icon again or remove it.

## Context

The owner's requests of 2026-12-07 (R6, R7), with a screenshot of Settings → Projects where three projects all show a
pale yellow tile. The avatar tints a hue picked by hashing the name over seven One Dark hues at 20 % opacity, so
similar names often land on the same yellow or orange, and the tint is faint on both themes. Initials always come from
the name and cannot be changed.

Icon lookup exists (`projects.rs`): it tries a fixed list of about 40 paths and takes the first that exists. It misses
`static/`, `resources/`, `src/assets/`, `icons/` folders, monorepos (`apps/web/public`), and iOS and Android app
icons, and it happily takes a wide wordmark `logo.png` over a square icon further down the list.

Forces: avatars render at 14 to 28 px in both light and dark themes, so the colour and its text must stay readable in
every theme; the scan runs on any folder the user picks, which can be a huge monorepo; SVGs from a project folder are
untrusted; existing `state.json` files must load without a version bump.

## Requirements

**User stories**:
- As a developer with several projects, I want each one to have its own colour so I can tell them apart at a glance.
- As a developer, I want to choose a project's short name and colour, like I rename it.
- As a developer, I want a project I add to show its own favicon or app icon without any setup.

**Acceptance criteria**:
- **AC-1 Palette**: `PROJECT_COLORS` holds 12 colours in hue order (red, orange, yellow, green, teal, sky, blue,
  indigo, violet, fuchsia, pink, slate), each with a light-theme and a dark-theme value. The avatar picks between them
  with `light-dark()`, so it follows the theme's `color-scheme`, user themes included.
- **AC-2 Soft tile**: an avatar without an image (initials or a chosen icon) is a tile of the project's colour at 55 %
  opacity over the surface. Its text or glyph is white on dark themes and the colour mixed 40 % with black on light
  themes; both keep at least 4.5:1 (measured 8.0:1 and 5.3:1 at worst on the built-in surfaces).
- **AC-3 New project colour**: a newly added project gets a random colour among the palette colours used by the
  fewest existing projects, preferring those farthest in hue from the colours in use, saved on the project.
- **AC-4 Existing projects**: a project saved before this change gets a colour when the state loads: the palette
  colour picked by a hash of its id, or, when that one is already taken, the first least used colour found by stepping
  5 places at a time from it (about 150° of hue). It is saved with the next state write, so it never changes after.
- **AC-5 Short name**: `Project.initials` is 1 to 3 letters or digits, or missing. Missing shows the initials derived
  from the name, as today ("norway-salmon" → "NS", "blokk" → "Bl"). Three letters render at a smaller size so they fit
  the smallest avatar.
- **AC-6 Edit short name**: Settings → Projects has a "Short name" row under Name with a text field (placeholder: the
  derived initials) and a preview tile beside it. Typing updates the project everywhere as you type; characters other
  than letters and digits are dropped, and at most three are kept. Clearing the field goes back to the derived
  initials. Escape restores the value the field had when it got focus (Settings also closes, as it does from Name).
- **AC-7 Edit colour**: Settings → Projects has a "Colour" row with one swatch per palette colour as a radio group;
  the current colour is checked; choosing one saves it and updates every avatar at once. Each swatch has its colour's
  name as its label and tooltip.
- **AC-8 Preview when an image wins**: when the project shows an image or a chosen icon, the short name and colour rows
  still preview the initials tile, and their descriptions say they show when the project has no image.
- **AC-9 Detection on add**: adding a project scans its folder (AC-10, AC-11) and, when it finds an icon, saves it as
  the project image through the existing `save_project_icon` file. A project with no icon found shows its initials on
  its colour. Projects never scanned (`imageCheckedAt` null) are scanned once at startup, as today.
- **AC-10 Where it looks**: a breadth-first walk from the project folder, at most 6 folders deep, at most 20,000
  entries and 400 ms. It skips hidden folders and `node_modules`, `target`, `dist`, `build`, `out`, `coverage`,
  `vendor`, `Pods`, `DerivedData`, `__pycache__`, `venv`, `test`, `tests`, `__tests__`, `fixtures`, `e2e` and
  `examples`; symlinks are not followed. Candidates are SVG, PNG, ICO, JPG and WebP files of 512 KB or less named
  `favicon`, `apple-touch-icon`, `android-chrome`, `icon`, `app-icon`, `logo` (with a size or `-square` suffix
  allowed, such as `logo192`, `icon-512`, `favicon-32x32`), images named only by size in an `icons` folder (Tauri's
  `src-tauri/icons/128x128.png`; other names there, such as UI icons, are ignored), Android `ic_launcher` in
  `mipmap-*` folders, and any PNG in an iOS `AppIcon.appiconset`.
- **AC-11 Best candidate**: each candidate is scored by its name (favicon and app icons over logos), its folder (the
  root, `public`, `static`, `assets`, `src/assets`, `app`, `src/app`, `resources`, `src/main/resources/static`,
  `src-tauri` and their `icons` folders over others), its depth, and its shape: SVG and square raster images of 64 px
  or more win, a raster under 64 px is a fallback, a raster more than 15 % off square loses to every square one, and
  one more than twice as wide as tall (a wordmark) is never used. Sizes come from the PNG header and the ICO
  directory; the larger square wins among the rest equal. Ties go to the shorter path, then the alphabetical one, so
  the result is stable.
- **AC-12 Untrusted SVG**: an SVG candidate must contain `<svg`; every project image is shown only through `<img>`
  with a data URL, never inlined, so scripts in it never run.
- **AC-13 Detect icon again**: Settings → Projects → Icon has "Detect icon again". It rescans; when it finds one it
  replaces the image and clears a chosen icon, with a toast naming the file ("Using public/favicon.svg"); when it finds
  none it keeps the current look and says "No icon found in <name>". The sidebar project menu's "Reset image" becomes
  "Detect icon again" with the same behaviour.
- **AC-14 Remove**: Settings → Projects → Icon has "Remove" while the project shows an image or a chosen icon. It
  deletes the image file, clears the chosen icon, and the project shows its initials on its colour. It is not scanned
  again on the next launch.
- **AC-15 Persisted**: `initials` and `color` are saved with each project in `state.json`; invalid values load as
  missing. No `STATE_VERSION` bump.
- **AC-16 Glossary and PRD**: `GLOSSARY.md` (Project) mentions the short name and colour; `docs/PRD.md` lists icon
  detection, short name and colour.

## Options considered

### Option 1: Score candidates from a bounded walk (chosen)

Walk the folder breadth first within a depth, entry and time budget, collect files whose names look like icons, read
each raster's size from its header, and pick the best by a score.

**Pros**: finds icons in monorepos and native app folders; prefers square icons over wordmarks; one predictable rule.
**Cons**: more code than a list; the budget can stop before a deep icon in a huge repository.

### Option 2: Extend the fixed path list

Add the new folders and names to `ICON_STEMS` and keep "first that exists wins".

**Pros**: tiny change, no walk. **Cons**: the list grows with every layout (the cross product of folders, names and
extensions is already 40 paths), still misses monorepos, and still cannot tell a square icon from a wordmark.

## Decision

**Chosen option**: Option 1. Detection lives in `projects.rs` as a pure function over a folder (tested with temp
folders); colour and short name are two optional `Project` fields with their palette in `workspace/constants.ts`.

## Rationale

The fixed list fails exactly where the owner's projects live (Spring Boot backends with `static/`, Tauri apps,
monorepos). A walk with a hard budget costs a few milliseconds on a normal project and is cut off on a huge one, and
the score is what makes "prefer square, 64 px or more, or SVG" possible. Twelve well separated hues, assigned so that
neighbours in use stay far apart, fix "every tile looks the same yellow"; one palette with a light and a dark value per
colour keeps the contrast checkable.

## Feature design

**Data model**: `Project.initials?: string | null` (1–3 letters or digits), `Project.color?: ProjectColorId | null`
(an id from `PROJECT_COLORS`). Both optional, so older states load unchanged.

**API surface**:

| Piece | Where | Notes |
|---|---|---|
| `project_icon(root) -> Option<FoundIcon { path, dataUrl }>` | `projects.rs` | changed: was `Option<String>`; `path` is relative to the root. AC-9 to AC-12 |
| `find_icon(root, budget)` | `projects.rs` | pure, tested. AC-10, AC-11 |
| `PROJECT_COLORS` | `workspace/constants.ts` | `{ id, label, light, dark }`. AC-1 |
| `projectColor`, `projectTileStyle`, `newProjectColor`, `assignMissingColors` | `workspace/utils.ts` | AC-1 to AC-4 |
| `projectShortName(project)`, `cleanInitials(text)` | `workspace/utils.ts` | AC-5, AC-6 |
| `detectProjectIcon(project)`, `removeProjectImage(project)` | `workspace/utils.ts` | AC-13, AC-14; replace `resetProjectImage` |
| `ProjectAvatar` `showInitials` prop | `workspace/components/project-avatar.tsx` | AC-8 preview |

**Value sourcing**:

| Value | Source |
|---|---|
| colour of a new project | `newProjectColor()`: random among the least used ids farthest in hue from those in use |
| colour of an old project | `assignMissingColors()` in `persist.ts`: `hash(project.id) % 12`, else stepping by 5 |
| derived short name | `projectInitials(project.name)`, unchanged |
| toast file name | `FoundIcon.path` |

**Key invariants**: the scan never follows symlinks out of the folder and never reads a file over 512 KB; a project
image is never rendered other than through `<img>`.

**Critical test scenarios**:
- Rust, temp folders: root favicon beats `public/logo.png`; a wide `logo.png` loses to a square `icon.png`; a 512 px
  `src-tauri/icons/icon.png` beats `src-tauri/icons/32x32.png`; `node_modules/x/favicon.ico` is ignored; an
  `apps/web/public/favicon.svg` is found; an Android `mipmap-xxxhdpi/ic_launcher.png` is found; a fake `.svg` without
  `<svg` is skipped; the entry budget stops the walk. **AC-10**, **AC-11**, **AC-12**
- In the app: add a folder with a favicon and one without; edit the short name and colour; light and dark themes.
  **AC-2** to **AC-9**

## Build plan

1. Rust detection: walk, candidates, size headers, score, `FoundIcon`; tests. **AC-10**, **AC-11**, **AC-12**
2. `ipc.ts` type, `detectProjectIcon`, `removeProjectImage`, sidebar menu. **AC-9**, **AC-13**, **AC-14**
3. Palette, fields, persistence, random colour on add, avatar. **AC-1** to **AC-5**, **AC-15**
4. Settings rows: short name, colour, icon actions. **AC-6**, **AC-7**, **AC-8**, **AC-13**, **AC-14**
5. Glossary and PRD. **AC-16**

## Decisions

Made while the owner was away:

- **Soft tiles at 55 % opacity** (owner, 2026-12-07, after first seeing solid fills: "too strong for the eye"). Text
  is white on dark themes and a deep shade of the colour on light ones, because white on a 55 % tint over a white
  surface drops under 3:1. Checked against the built-in surfaces (`#ffffff`, `#f3f3f3`, `#f6f8fa`, `#282c34`,
  `#1e1e1e`, `#0d1117`, `#21252b`): 5.3:1 at worst on light, 8.0:1 on dark.
- **Twelve well separated hues**: amber and lime were dropped (they read as orange and green at 55 %) for yellow and
  fuchsia. Light values are Tailwind 600 or 700 shades; dark themes use a deeper one where the light value is a 600.
- **Colours are raw hex in `PROJECT_COLORS`**, not theme tokens: project avatar hues are an allowed exception in the
  UI conventions, and a per-theme token would need all 18 themes and user themes to define 12 more colours.
  `light-dark()` gives the theme awareness.
- **New projects: random among the least used colours, farthest in hue from the ones in use**, so the first twelve
  projects never repeat a colour and the first few are far apart.
- **Old projects get a colour hashed from their id**, not their name (renaming does not change it), saved on load.
  A pure hash put two of the owner's three projects on neighbouring oranges, so a taken colour gives way to the first
  free one 5 steps (about 150° of hue) along.
- **Short name keeps the case you type** ("Bl" stays "Bl") and allows digits; anything else is dropped. Live update,
  no Save button, like the colour.
- **Colour also tints a chosen Lucide icon**; an image is shown as is.
- **Detect icon again keeps the current look when nothing is found**, so a picked file is never lost by accident;
  Remove is the explicit way back to initials.
- **No new crate**: PNG and ICO sizes are read from their headers by hand; JPG and WebP count as unknown size.
- **Budget**: 6 folders deep (Android's `android/app/src/main/res/mipmap-*` is exactly 6), 20,000 entries, 400 ms.
- **Only size-named images count in an `icons` folder**: `src/components/icons/arrow-left.svg` is a UI icon, not the
  project's.
- **Wordmarks are dropped**, not just scored down: a logo twice as wide as tall is unreadable in a 16 px square, and
  the initials tile is better.
- **Escape in Short name closes Settings too**: Radix handles Escape on the document before the field sees it, the
  same as the Name field today. Fixing it means changing `settings-dialog.tsx`, left alone while other pages change.
- **Symlinks are not followed** during the walk.

## Consequences

**Positive**:
- Projects are easy to tell apart; most real projects get their own icon with no setup.

**Negative / tradeoffs**:
- The walk reads directories on every add and every "Detect icon again"; on a huge repository it may stop before a
  deep icon.
- A dark SVG logo can be hard to see on a dark theme; the user can pick a file or remove it.
- `project_icon`'s return type changed; its one caller changed with it.

**Neutral**:
- `resetProjectImage` is gone; its two callers use `detectProjectIcon`.
