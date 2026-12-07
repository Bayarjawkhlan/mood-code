# T3 Code mobile: screen reference for React Native (Expo)

Source: 14 iPhone screenshots of T3 Code mobile (alpha), all **light mode**. No dark mode screen was captured.

## How to read this

- **Units:** points. Screenshots are 924×2000 px; device assumed 390×844 pt (≈2.37 px/pt). All sizes are estimates.
- **Colours:** hex values are sampled from the pixels unless marked "estimate". Glass surfaces vary with what is behind them.
- **Fonts:** body text looks like **DM Sans** (estimate). Native navigation titles and context menus use the
  **system font (SF Pro)**. Code uses a system monospace (SF Mono look, estimate).
- **SF Symbol names** are best matches, not confirmed.
- Names, paths, titles and the account address are **sample data** (replaced with neutral examples). "T3 Code" is the reference app's brand;
  replace the name and logo with your own.
- The look is iOS 26 "Liquid Glass": floating white capsules and circles with a hairline edge and a soft shadow.

## Screen index

| ID | Screen | File suffix (after the shared prefix `389e5580-39f1-4b0d-8130-bab2510bc542-`) |
| -- | ------ | --------------------------------------------------------------------------- |
| S1 | Threads home, Settled collapsed | `b1498209-6e53-4834-8266-912868d366e3.png` |
| S2 | Threads home, Settled expanded | `081bf57a-2fa2-42b5-8e79-cfab06000c05.png` |
| S3 | Thread search active | `4f2dc4d8-3134-4c62-a357-0f106ceb807b.png` |
| S4 | Choose project sheet | `77b428b8-0f37-4165-a158-23b35140c326.png` |
| S5 | Settings sheet, top | `fd418f33-6451-4733-b2c0-1c3def1ccfe9.png` |
| S6 | Settings sheet, bottom | `0c7baf77-dac6-47d1-8107-b824b92b2050.png` |
| S7 | Pulls tab, error state | `1b55c876-0174-4ab8-beaa-de83f76823cd.png` |
| S8 | Pulls tab, filter row scrolled | `bbcb1f2f-2b9d-42d2-ab67-5aebd4f0ef3e.png` |
| S9 | Thread chat | `1fcf346e-c658-46bf-96d2-9884430dc161.png` |
| S10 | Thread chat, Git menu | `394e153e-e239-4e3d-bf07-7025926ff9eb.png` |
| S11 | Thread chat, Terminal menu | `01d0d120-bbbe-4206-97ea-b347c2b2b6a6.png` |
| S12 | Files tree, root | `86175ea2-2dae-480a-ba52-21f12d82a044.png` |
| S13 | Files tree, expanded | `3fd122ed-c289-495e-8305-93bd59983f41.png` |
| S14 | File viewer | `e97f9204-9bb4-4367-bddc-dff6172aa75a.png` |

---

## S1. Threads home (Settled collapsed)

**Identity:** `…b1498209….png`. Root screen, "Threads" tab.

**Navigation**
- App entry point. Selected tab in the floating bottom tab bar.
- Custom large header (brand wordmark on the left, glass button capsule on the right). Not a native large title.

**Content, top to bottom**
1. Status bar (system).
2. Header row:
   - Wordmark: `T3` (heavy, #272729) + `Code` (regular/medium, #6F6F78), ≈21 pt.
   - Badge `ALPHA`: ≈11 pt, bold, letter-spaced, #6F6F78 on a very faint pill (#FAFAFA).
   - Right capsule ≈105×44 pt with two icon buttons: search (`magnifyingglass`) and settings (`gearshape`).
3. Filter chips (left aligned, gap ≈8 pt):
   - `All environments` + `chevron.down`
   - `All projects` + `chevron.down`
4. Active thread rows, separated by hairlines:
   - Row 1: project icon + `mood-code`, right `19m`; title `Open Links in Default Browser`; branch `main`;
     provider badge bottom right.
   - Row 2 (running): `mood-code`, right: dashed circle (`circle.dashed`) + `Working`; title (2 lines, ellipsis)
     `Desktop Workspace Layout Overhaul, Desktop Workspace Layout Overhaul, Desktop Workspa…`; `main`; badge.
   - Row 3: `mood-code`, `2d`; title `Working Branch Not Showing Updates`; `main`; badge.
5. Section divider: `Settled (389)`, a horizontal rule filling the remaining width, `chevron.down` at the far right.
6. Empty space.
7. Floating tab bar (left) and floating compose button (right).

**Thread row anatomy**
```
[icon 14] mood-code                                   19m
Open Links in Default Browser
main                                        [provider 16]
```
- Line 1: project icon (≈14 pt rounded square) + project name ≈15 pt #6F6F78; time ≈14 pt #71717A, right.
- Line 2: title ≈17 pt medium #272729, max 2 lines, tail ellipsis.
- Line 3: branch ≈13 pt monospace #6F6F78; provider mark right: coral starburst (#DEAE9C) with tiny dark
  letters `CL` overlapping its lower right corner.
- Height ≈84 pt (1-line title), ≈108 pt (2-line title). Horizontal padding ≈17 pt.
- Separator: 1 px #EBEBED, inset ≈17 pt on the left, runs to the right screen edge.

**Running state**
- The whole row (icon, project, title, branch, badge) looks faded, ≈55% opacity (title reads #878788).
- Status text and spinner: light blue #82B8E0, ≈15 pt semibold, replaces the time. The spinner likely rotates (estimate).

**Project icons:** the project's own app icon when it has one (here a dark #22252B square with an "M" and a blue
#74ADE9 dot).

**Tab bar**
- Glass capsule ≈188×62 pt, ≈20 pt from the left, ≈21 pt from the bottom.
- Two items, icon above label (label ≈11 pt semibold):
  - `Threads`: `text.bubble.fill` when selected, `text.bubble` when not.
  - `Pulls`: `arrow.triangle.pull`.
- Selected item: grey lozenge #EAE9EA behind it, icon and label blue #3880EF. Unselected: near black.

**Compose button:** separate glass circle ≈62 pt, bottom right, `square.and.pencil`, near black.

**Interaction**
- Section divider toggles the Settled list.
- Chips open pickers (menus presumably, not shown).
- No swipe actions or long-press menus are visible in any screenshot.

---

## S2. Threads home (Settled expanded)

**Identity:** `…081bf57a….png`.

**Navigation:** same screen as S1 after tapping the `Settled` divider. The list scrolls under the tab bar and compose button.

**Content**
- Header, chips and three active rows as in S1.
- Divider now reads `Settled` (no count) with `chevron.up`.
- Compact single-line rows, row pitch ≈44 pt, **no separators**:

| Leading icon | Title | Time |
| ------------ | ----- | ---- |
| project icon, faded | `Desktop App UI Overhaul` | `17h` |
| project icon, faded | `RAM Use of Two App Windows` | `2d` |
| `NP` monogram | `Rust Editor with Harness Orchestration` | `3d` |
| `folder.fill` grey | `Pitch Deck Outline` | `3d` |
| `folder.fill` grey | `Fix pnpm Build Missing Global Binary` | `3d` |
| `NP` monogram | `Weather API Rewrite in Go` | `3d` |
| `folder.fill` grey | `Update Portfolio Link to example.dev` | `3d` |
| (hidden by tab bar) | partly visible `… Voice Agent Phone Number S…` | |
| `folder.fill` grey | `Spreadsheet Import Flow` | `3d` |

**Visual**
- Title ≈17 pt regular #6F6F78 (muted compared with active rows). One line.
- Time ≈14 pt **monospace**, #6F6F78, right aligned.
- Icon ≈14 pt, then ≈10 pt gap. `NP` monogram: ≈15 pt rounded square, very light grey fill, bold ≈8 pt grey
  letters; it probably means "No project" (estimate).

**Interaction:** content shows through the glass tab bar and compose button.

---

## S3. Thread search

**Identity:** `…4f2dc4d8….png`.

**Navigation:** tap the header magnifier on S1/S2. Inline search, not a new screen.

**Content**
1. Header unchanged (wordmark, ALPHA, search + gear capsule).
2. New search row, inserted between header and chips:
   - Glass search field ≈303×44 pt, `magnifyingglass` + placeholder `Search threads`.
   - Separate glass circle ≈44 pt with `xmark` (cancel).
3. Filter chips pushed down ≈54 pt.
4. Same thread list and `Settled` section (expanded in this capture).
5. System keyboard (light, lowercase QWERTY, `123`, emoji, globe, dictation mic).

**Visual**
- Caret #4B6AEA (app tint). Placeholder grey, ≈17 pt.
- Return key is the search magnifier, disabled (grey #C0C1C5) while the query is empty.
- Keyboard background #E2E3E7, iOS 26 rounded top corners.

**Interaction**
- Field autofocuses. Use `returnKeyType="search"` and `enablesReturnKeyAutomatically`.
- `xmark` closes search. Results and no-results states are not shown.

---

## S4. Choose project sheet

**Identity:** `…77b428b8….png`.

**Navigation**
- Most likely opened by the compose button (estimate: the subtitle "Start a task without a project" says it is
  the new-thread flow).
- Floating **page/form sheet** over the home screen, with grabber. Parent dimmed with ≈20% black.

**Sheet geometry**
- Top at ≈130 pt; inset ≈8 pt from left, right and bottom; corner radius ≈34 pt on all corners.
- Background #FCFCFC. Grabber ≈56×4 pt, #C2C2C4, centred near the top.

**Content, top to bottom**
1. Header: centred title `Choose project` (≈18 pt bold); right glass circle ≈44 pt with `plus` (add a project).
2. Single card:
   - Leading `text.bubble` (thin, grey).
   - Title `No project`; subtitle `Start a task without a project`.
   - Trailing `chevron.right`.
3. Gap ≈12 pt, then one grouped card with all projects, hairline separators between rows:

| Icon | Title | Subtitle (as shown) |
| ---- | ----- | ------------------- |
| app icon | `mood-code` | `/Users/me…projects/mood-code` |
| folder | `ledger-api` | `/Users/me…ts/ledger-api` |
| folder | `weather-app` | `/Users/me…jects/weather-app` |
| folder | `notes-sync` | `/Users/me…s/notes-sync` |
| folder | `portfolio` | `/Users/me…ts/projects/portfolio` |
| folder | `invoice-approval-service-team` (wraps to 2 lines) | `/Users/me…pproval-service-team` |
| folder | `cli-tools` | `/Users/me…projects/cli-tools` |
| folder | `basic-ecommerce` (behind search bar) | `…ts/basic-ecommerce` |
| folder | `basic-streaming-service` | (cut off) |

4. Floating glass search field pinned to the sheet bottom: `magnifyingglass` + `Search projects`.

**Visual**
- Cards: fill #F4F4F5, radius ≈22 pt, side margin ≈17 pt inside the sheet.
- Row: min height ≈62 pt (≈84 pt when the title wraps). Icon ≈16 pt at ≈17 pt from the card edge; text starts
  ≈47 pt from the card edge.
- Title ≈17 pt **bold** #272729; subtitle ≈15 pt #6F6F78, **middle truncation** (`ellipsizeMode="middle"`).
- Chevron #BDBDC1.

**Interaction**
- List scrolls under the search field. Drag grabber or swipe down to dismiss.
- Tapping a row presumably opens a new-thread composer (not shown).

---

## S5. Settings sheet (top)

**Identity:** `…fd418f33….png`.

**Navigation**
- Header gear on S1/S2/S7.
- Same floating sheet style and geometry as S4. Pushes to detail pages (chevrons; none captured).

**Header:** centred `Settings` (≈18 pt, system bold, black). Right glass capsule with two buttons: `xmark` (close)
and `line.3.horizontal.decrease` (three shrinking lines; purpose unknown, possibly a filter/scope menu, estimate).

**Content: grouped sections** (header text, then an inset card; every row has an outline icon and `chevron.right`)

Section `Connections`
| Icon (SF Symbol) | Label | Trailing value |
| ---------------- | ----- | -------------- |
| `person.crop.circle` | `T3 Account` | `name…mail.com` (middle truncated) |
| `desktopcomputer` | `Environments` | `1` |
| `bell.badge` | `Notifications` | |

Section `Interface`
| `paintbrush` | `Appearance` | |
| `keyboard` | `Keyboard` | |
| `mic` | `Microphone` | |

Section `Automations`
| `clock` | `Scheduled tasks` | |

Section `Projects & threads`
| `folder` | `Organization` | |
| `text.bubble` | `Thread behavior` | |
| `arrow.turn.left.up` (up arrow with a curved tail) | `Follow-ups` | |

**Visual**
- Section header: ≈15 pt medium #6F6F78, sentence case (not uppercase), ≈6 pt further in than the card edge.
- Card: #F4F4F5, radius ≈22 pt, **no visible row separators**.
- Row height ≈47 pt. Icon ≈18 pt, #272729, ≈14 pt from the card edge. Label ≈17 pt #272729, ≈44 pt from the card edge.
- Value ≈15 pt #6F6F78, before the chevron. Chevron #BDBDC1.
- Section spacing: ≈24 pt above a header, ≈10 pt below it.

**Interaction:** content scrolls under the header, which blurs and gains a hairline once scrolled.

---

## S6. Settings sheet (bottom)

**Identity:** `…0c7baf77….png`. Same sheet as S5, scrolled to the end.

**Content**
Rest of `Projects & threads`:
| `text.bubble` | `Thread behavior` |
| `arrow.turn.left.up` | `Follow-ups` |
| `archivebox` | `Archived Threads` |

Section `Server settings`
| `person.crop.circle` | `Provider accounts` |
| `text.bubble` | `New threads` |
| `arrow.triangle.branch` | `Source control` |
| `text.alignleft` | `Agent behavior` |
| `arrow.clockwise` | `Maintenance` |

Section `App`
| `chart.bar.fill` | `Usage` |
| `info.circle` | `About T3 Code` |

All rows have `chevron.right`. No switches, footers or version string are shown.

**Visual:** header now has a translucent blur backdrop with a hairline under it; `Organization` shows through it.

---

## S7. Pulls tab (error state)

**Identity:** `…1b55c876….png`.

**Navigation:** `Pulls` tab. Same wordmark header, tab bar and compose button as S1.

**Content, top to bottom**
1. Header.
2. Horizontally scrolling filter chips:
   - `line.3.horizontal.decrease` + `Filters`
   - `Open` + chevron
   - `All PRs` + chevron
   - `Labels` + chevron
   - `Au…` (Author, clipped at the right edge)
3. Inline per-environment error, left aligned:
   ```
   Studio MacBook Pro: Expected "merge" | "ready" | "draft" | "close" | "reopen" | "update-branch" |
   "enable-auto-merge" | "disable-auto-merge" | "revert" | "approve-workflows"
     at ["value"]["providers"][0]["actions"][5]
   ```
4. Centred empty/error state:
   - Title `Couldn't load pull requests`
   - Body: the same error text without the machine name.

**Visual**
- Banner: ≈14 pt #6F6F78, line height ≈19 pt, margin ≈14 pt, no background or icon.
- State title ≈21 pt bold #272729; body ≈17 pt #6F6F78, centred, line height ≈24 pt, side margins ≈55 pt.
- State block sits slightly above the vertical centre.

**Interaction:** no retry button. Pull-to-refresh is likely (estimate). The raw schema error is a bug in the
reference app; show a friendly message and a retry in your build.

**Not shown:** the loaded pull request list, its row design, and the empty "no pull requests" state.

---

## S8. Pulls tab (filters scrolled)

**Identity:** `…bbcb1f2f….png`. Same as S7 with the chip row scrolled to its end.

**Content:** clipped `…ers` (Filters), `Open`, `All PRs`, `Labels`, `Author` (each with `chevron.down`).
Everything else matches S7.

**Interaction:** the chip row is a horizontal `ScrollView` that bleeds to both screen edges, no scroll indicator.

---

## S9. Thread chat

**Identity:** `…1fcf346e….png`.

**Navigation**
- Push from a thread row. Full screen; **tab bar and compose button are hidden**.
- Header with inline, left-aligned two-line title.

**Header** (≈100 pt including the status bar; translucent, content scrolls and blurs under it, hairline bottom)
- Back: glass circle ≈44 pt, `chevron.left`.
- Title `Open Links i…` (≈17 pt system bold, truncated).
- Subtitle `mood-code · Studio…` (≈13 pt #86868A, truncated): project · environment name.
- Right glass capsule ≈167×44 pt with three buttons:
  1. `apple.terminal` (rectangle with `>_`): terminal menu (S11)
  2. `folder`: files (S12)
  3. `point.topleft.down.to.point.bottomright.curvepath` (two nodes joined by a curve): git menu (S10)

**Transcript** (visible portion, an assistant reply)
1. Code block (continues above): monospace, nested dash list, **does not wrap**, scrolls horizontally.
   Sample lines: `- .github/workflows/release.yml:`, `- Runs when a v* tag is pushed. Uses`,
   `- Document the release steps in docs/:`, `- how to cut a release`,
   `Done when the workflow file is valid, t…`
2. Paragraph: `The two steps that need you are generating the signing key and adding it to GitHub secrets. After
   that, releasing is `pnpm release 0.2.0` and `git push --tags`, and installed apps update themselves.`
3. Paragraph with bold lead `Corrected prompt:`.
4. Paragraph with bold lead `English tip:`, including a bold word inside the sentence.
5. Message footer: copy (`doc.on.doc`), fork/branch (`arrow.triangle.branch`), timestamp `17:53`.

(The paragraph text is sample assistant output, not UI copy.)

**Markdown styling**
- Assistant messages have **no bubble**, no avatar, no name: full-width text on the page background.
- Body ≈16–17 pt DM Sans #272729, line height ≈23 pt, side margin ≈20 pt, paragraph gap ≈9 pt.
- Bold: same size, bold weight.
- Inline code: monospace, muted #6F6F78, no visible background.
- Code block: fill #FFFFFF, 1 px border ≈#EBEBED, radius ≈10 pt, inner padding ≈12 pt, ≈14 pt monospace
  #272729, line height ≈23 pt, margin ≈20 pt. No language label, copy button or syntax colour visible.
- Footer: icons ≈15 pt and time ≈13 pt, all #6F6F78, gap ≈20 pt between items.

**Composer** (floating, collapsed state)
- Glass capsule ≈364×48 pt, ≈13 pt side margins, ≈40 pt above the screen bottom.
- Left `plus` (attach/more).
- Placeholder `Ask the repo agent, or run a…` (≈17 pt #6F6F78, truncated).
- `mic` (dictation).
- Send: ≈30 pt circle with white `arrow.up`; disabled fill #DCE2F5. Enabled fill is presumably the tint
  #4B6AEA (estimate).

**Interaction**
- Scroll indicator at the right edge. Content fades behind the header and composer.
- Not shown: focused/expanded composer, model or mode picker, attachments, user messages, tool-call cards,
  streaming state, stop button, approval prompts.

---

## S10. Thread chat: Git menu

**Identity:** `…394e153e….png`.

**Navigation:** tap the third header button on S9. **Anchored popover menu** (iOS 26 menu that grows from the
capsule), no dimming of the page.

**Menu geometry:** ≈250 pt wide, ≈300 pt tall, right edge ≈14 pt from the screen edge, top ≈48 pt
(covers the header buttons). Radius ≈30 pt. Frosted fill ≈#F8F8F8, soft large shadow.

**Content**
| Icon | Title | Subtitle | State |
| ---- | ----- | -------- | ----- |
| (section header) | `Git` | | grey, ≈14 pt |
| branch curve | `main` | `2 changed · 85 ahead` | disabled (info only) |
| `arrow.up.circle` | `Commit & push` | | enabled |
| `text.bubble` | `Review changes` | `Turn diffs and worktree changes` | enabled |
| `ellipsis` | `More` | `Commit, files, branches` | enabled |

**Visual**
- Title ≈17 pt system regular #090909; subtitle ≈14 pt #929292; disabled title ≈#ABABAC.
- Icon column ≈40 pt wide; text starts ≈64 pt from the menu edge. No separators.

**Interaction:** tap outside to dismiss. `More` and `Review changes` lead to screens that were not captured.

---

## S11. Thread chat: Terminal menu

**Identity:** `…01d0d120….png`.

**Navigation:** tap the first header button on S9. Same anchored menu style as S10 (≈250×275 pt).

**Content**
| Icon | Title | Subtitle | State |
| ---- | ----- | -------- | ----- |
| (section header) | `Terminal` | | |
| `play` | `No project scripts` | `This project has no saved scripts yet` | disabled |
| `apple.terminal` | `Terminal 1` | `Ready · mood-code` | enabled |
| `plus` | `Open new terminal` | `Start another shell for this thread` | enabled |

Subtitles wrap to two lines.

**Implied:** project scripts become runnable rows with `play`; each thread can have several shells; each shell has
a status. The terminal screen itself is not shown.

---

## S12. Files tree (root)

**Identity:** `…86175ea2….png`.

**Navigation:** folder button on S9. Pushed screen (possibly also reachable from Git > More).

**Header:** back circle; title `Files` (≈18 pt system bold); subtitle `mood-code` (≈13 pt grey). No right button.

**Content** (collapsed folders first, then files; dot-names sort first)
- Folders (`chevron.right` + `folder` outline + name): `.agents`, `.claude`, `.tanstack`, `.vscode`, `dist`,
  `docs`, `graft`, `node_modules`, `public`, `scripts`, `src`, `src-tauri`
- Files (type icon + name):
  - `.gitignore`: orange git diamond #F09265
  - `.ignore`: grey generic document (`doc.fill`)
  - `AGENTS.md`: grey circle with a `>_` prompt
  - `CLAUDE.md`: coral asterisk #D28F75
  - `GLOSSARY.md` (partly visible behind the search bar)
- Floating search field at the bottom: `magnifyingglass` + `Search files` (glass pill ≈334×48 pt, ≈28 pt side
  margins, ≈28 pt from the bottom).

**Visual**
- Row pitch ≈42 pt, no separators, no cards, background #FCFCFC.
- Chevron ≈12 pt #71717A at ≈17 pt from the left; folder icon ≈15 pt at ≈35 pt; name at ≈58 pt.
- Names ≈17 pt #6F6F78 regular.
- No sizes, dates or git status marks. Ignored folders (`dist`, `node_modules`) are listed and not dimmed.

**Interaction:** tap a folder to expand in place; tap a file to push the viewer. List scrolls under the search field.

---

## S13. Files tree (expanded)

**Identity:** `…3fd122ed….png`.

**Content**
```
v .agents
  v skills
    v architect
      > agent-modes
      > agents
      v internal
          after-subagent.md
          design-conversation.md
          tool-discovery.md
        agent-prompt.md
        SKILL.md
        spec-template.md
    > audit
    > check
    > debug
    > develop
    … (rust-async-patterns, partly visible)
```

**Visual**
- Indent ≈18 pt per level. Open folders show `chevron.down`; the folder icon does not change.
- Files have no chevron; their icon sits in the same column as sibling folder icons.
- Markdown icon: green `M↓` glyph #4A9C4E.

**Interaction:** same search field as S12. Search results view not shown.

---

## S14. File viewer

**Identity:** `…e97f9204….png`.

**Navigation:** push from a file row in S12/S13.

**Header**
- Back circle.
- Title `after-subagent.md` (≈18 pt system bold).
- Subtitle `mood-code · .agents/skills/architect/inter…` (≈13 pt grey, tail truncated).
- Right glass circle with `ellipsis` (menu contents not shown).

**Content:** read-only source view with line numbers 1–34 visible; the **raw markdown**, not rendered.
Sample: `# Architect Main Flow: after the spec is writt…`, `### After the spec is written`,
`**Check your own work before presenting**: Rea…`, ``- All modes: `## Summary` (the plain words hum…``.

**Visual**
- Code area background #FFFFFF, edge to edge, no card.
- Monospace ≈12.5 pt, line height ≈22 pt.
- Gutter ≈45 pt wide; numbers right aligned, #74747D; text starts at ≈53 pt.
- Syntax colours: text #1F2227; headings and inline code #214EA8; list markers #8A3E15.
- Lines do not wrap.

**Interaction:** vertical and horizontal scroll (the gutter probably stays fixed, estimate). No bottom bar, no
tab bar, no editing controls.

---

## 1. Design system

### Palette

| Token | Hex | Use |
| ----- | --- | --- |
| `background` | #FCFCFC | Pages and sheets |
| `surface.code` | #FFFFFF | Code blocks, file viewer |
| `surface.group` | #F4F4F5 | Grouped cards in sheets |
| `surface.glass` | #F7F7F7–#FAFAFA, translucent | Chips, capsules, circles, menus, composer |
| `surface.selected` | #EAE9EA | Selected tab lozenge |
| `separator` | #EBEBED | Row hairlines, code block border |
| `rule` | #E4E4E7 | Section divider line |
| `text.primary` | #272729 | Titles, body, row labels |
| `text.secondary` | #6F6F78 / #71717A | Meta, subtitles, placeholders, file names |
| `text.tertiary` | #929292 | Menu subtitles |
| `text.disabled` | #ABABAC | Disabled menu items |
| `chevron` | #BDBDC1 | Disclosure arrows |
| `tint.tab` | #3880EF | Selected tab |
| `tint.primary` | #4B6AEA | Caret; likely the send button |
| `tint.primaryMuted` | #DCE2F5 | Disabled send button |
| `status.working` | #82B8E0 as seen (faded row) | Running thread |
| `brand.claude` | #D28F75 / #DEAE9C | Claude marks |
| `file.markdown` | #4A9C4E | Markdown icon |
| `file.git` | #F09265 | Git file icon |
| `syntax.accent` | #214EA8 | Headings, inline code in viewer |
| `syntax.punct` | #8A3E15 | List markers |
| `scrim` | black ≈20% (#C9C9C9 result) | Behind sheets |
| `grabber` | #C2C2C4 | Sheet handle |

No error red, success green or warning amber appears. The error state is plain grey text. Define those yourself.

### Type scale (estimates)

| Style | Size / weight | Font | Use |
| ----- | ------------- | ---- | --- |
| `brand` | 21 / 800 + 500 | brand sans | Wordmark |
| `stateTitle` | 21 / 700 | DM Sans | Empty and error titles |
| `navTitle` | 17–18 / 700 | System | Header and sheet titles |
| `rowTitle` | 17 / 500 (700 in project list) | DM Sans | Thread and project names |
| `body` | 17 / 400, line 23 | DM Sans | Chat, settings rows, file names |
| `meta` | 15 / 400–500 | DM Sans | Project name, subtitles, section headers, chips |
| `caption` | 13–14 / 400 | DM Sans / System | Header subtitle, timestamps, banner |
| `tabLabel` | 11 / 600 | System | Tab bar |
| `badge` | 11 / 700, tracked | DM Sans | `ALPHA` |
| `code` | 14 / 400, line 23 | Mono | Chat code blocks |
| `codeSmall` | 12.5–13 / 400, line 22 | Mono | Viewer, branch names |

### Radii

- Capsules, chips, search fields, composer, circle buttons: full (height / 2).
- Sheets ≈34 pt. Menus ≈30 pt. Grouped cards ≈22 pt. Code block ≈10 pt. Small icons ≈3–4 pt.

### Spacing and sizes

- 4 pt grid (estimate). Screen margin ≈17 pt; chat text margin ≈20 pt.
- Circle and capsule header buttons: 44 pt tall. Filter chips: ≈29 pt tall, ≈11 pt text padding, 8 pt gap
  (add `hitSlop` to reach 44 pt).
- Row pitch: file tree 42, compact thread 44, settings 47, project 62, active thread 84–108.
- Floating bottom elements: ≈20 pt from the edges.

### List and card styles

1. **Feed list** (threads): plain, full width, inset hairlines, three-line rows.
2. **Compact list** (settled threads, file tree): plain, no separators.
3. **Inset grouped** (settings): #F4F4F5 card, no separators, chevrons.
4. **Inset grouped two-line** (projects): same card with separators.
5. **Anchored menu**: grey section label, icon + title + optional subtitle, disabled rows for information.

### Suggested Expo building blocks (suggestions, not observed)

- Expo Router native stack; `NativeTabs` for the tab bar. The separate compose circle may need a search-role
  tab trick or a custom floating view.
- Sheets: `presentation: "formSheet"` with a visible grabber and one large detent.
- Header menus: `Stack.Toolbar` menus or `@expo/ui` `Menu`, which give subtitles and disabled items natively.
- Glass: `expo-glass-effect`, with a solid #F7F7F7 + hairline + shadow fallback.
- Icons: `expo-symbols`. Lists: FlashList for threads, transcript, file tree and file lines.

---

## 2. Navigation map

```
Root: tabs [Threads | Pulls] + floating compose button
|
+-- Threads (S1)
|     +-- "Settled" divider ........ expand/collapse in place (S2)
|     +-- search button ............ inline search + keyboard (S3)
|     +-- gear ..................... Settings sheet (S5, S6)
|     |       +-- every row ........ detail page            [not captured]
|     +-- environment/project chips  pickers                [not captured]
|     +-- thread row ............... Thread chat (S9)       push, no tab bar
|             +-- terminal button .. Terminal menu (S11)
|             |       +-- terminal rows ... terminal screen [not captured]
|             +-- folder button .... Files (S12 -> S13)
|             |       +-- file ..... File viewer (S14)
|             |               +-- "..." menu               [not captured]
|             +-- git button ....... Git menu (S10)
|                     +-- Commit & push / Review changes / More [not captured]
|
+-- Pulls (S7, S8)
|     +-- filter chips ............. pickers                [not captured]
|     +-- PR row ................... PR detail              [not captured]
|
+-- Compose button ................. Choose project sheet (S4)  [trigger inferred]
        +-- "+" .................... add project            [not captured]
        +-- project / No project ... new thread composer    [not captured]
```

---

## 3. Features implied

### Shown in the screenshots

- **Threads list:** active vs settled, running status, time, project, branch, provider mark, filters by
  environment and project, search field.
- **Projects:** picker with names, paths, icons, search, add button, and a "No project" option.
- **Thread chat:** markdown reply, code blocks, inline code, copy, fork/branch action, timestamp, composer with
  attach, dictation and send.
- **Git:** branch, changed and ahead counts, and menu entries for commit & push, review, more.
- **Terminal:** the menu only (existing shell, new shell, project scripts).
- **Files:** lazy tree with type icons, search field, read-only highlighted viewer.
- **Settings:** the index only, with all section and row names.
- **Pull requests:** tab, filter chips and the load-error state.
- **Multi-machine:** environment filter, `Environments 1`, machine name in the chat header and error banner.
- **Account:** a signed-in account row.

### Only implied (design them yourself)

- **Pairing or connection:** no pairing, QR, sign-in, onboarding, offline or reconnecting screen.
- **Approvals and questions:** no approve/deny card, permission prompt or "needs input" status.
- **Agent activity:** no tool calls, diffs, thinking, streaming, stop or queued follow-ups
  (only a `Follow-ups` settings row and the `Working` status).
- **User messages:** no user bubble is visible.
- **New thread composer:** model, provider, mode and branch/worktree choices are not shown.
- **Terminal screen**, **diff review**, **commit sheet**, **branch switcher**.
- **Loaded pull requests** and PR detail.
- **Notifications**, **scheduled tasks**, **archived threads**, **usage**, **appearance** (suggests a dark theme),
  **keyboard**, **microphone**, **provider accounts**, **about**: rows only.
- **Swipe actions and long-press menus:** none captured. "Settled" and "Archived Threads" suggest swipe to
  settle or archive (guess).
- **Loading skeletons and empty states** other than the PR error.
