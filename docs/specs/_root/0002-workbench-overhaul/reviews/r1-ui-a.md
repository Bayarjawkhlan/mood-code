# ui review, round 1 (phase A)
verdict: pass

Reviewed at 1814cd3 (exported to /tmp, Vite on :1475, Tauri IPC mocked) at 1440×900 and 900×560: empty first
launch, flat list (running, failed, stopped, no-turn, no-project, long names, overflow with sticky Snoozed/Settled,
both expanded), filter popover + project menu, palette (+ no-match), start page, settings (Editor, Agents, search,
no-match), file tree (deep folder, sticky ancestors, git colours), editor TSX + Rust, quick open, sidebar hidden,
tooltips, keyboard focus. Shots: `$TMPDIR/factory/workbench-overhaul/shots/ui-a-*.png` (`ui-a-1440-*`, `ui-a-900-*`,
`ui-a-zoom-*`, `ui-a-focus-*`). Traffic-light row judged from `fix-a-12-tauri-titlerow.png` (same head): lights,
toggle, mark and arrows share one centre line. No blocker or major: list, tree, palette, settings and top bar read
close to the T3/Cursor references, 13px text and 22px tree rows hold throughout, and the 900×560 layouts do not clip.

## Findings
### F1 [minor] Tooltips are light pills on a dark app
where: every BarButton tooltip (top bar, title row); `src/components/ui/tooltip.tsx:44,50`
evidence: tooltip is `bg-foreground` (#abb2bf) with dark text and arrow, the only light surface in the app; popovers,
menus and palette are #21252b. `ui-a-1440-21-tooltip.png`
fix: `bg-popover text-popover-foreground ring-1 ring-foreground/10 shadow-md` (same recipe as the dropdown), Kbd inside
it `bg-muted`; arrow `bg-popover fill-popover` or drop the arrow (Cursor has none).

### F2 [minor] Three search fields, three fills and three focus treatments
where: sidebar search `src/features/sidebar/components/sessions-view.tsx:56`; settings search
`src/features/settings/components/settings-nav.tsx:28`; palette/filter `CommandInput`
evidence: sidebar search is `bg-input/60` (#3e4452 at 60%, lighter than the sidebar); the filter popover input right
under it is the darker input colour #1d1f23; settings search is #1d1f23 with a 3px blue `ring-ring/50` on focus, the
others show no ring. `ui-a-1440-24-project-menu.png` (both fields in one shot), `ui-a-1440-14-settings-search.png`
fix: one recipe for all search fields: `bg-(--input-background)` (#1d1f23), `border border-transparent`, radius 6px,
focus `border-ring/60` with no ring (in settings-nav override the InputGroup's focus ring:
`has-[[data-slot=input-group-control]:focus-visible]:ring-0`).

### F3 [minor] Modal elevation differs between palette, quick open and settings
where: `src/components/ui/dialog.tsx:41` (overlay), `new-session-palette.tsx:81`, `editor/components/quick-open.tsx`,
`settings-dialog.tsx:80`
evidence: palette and quick open: overlay black/10 + backdrop blur, ring only, no drop shadow; settings: overlay
black/45 + `shadow-2xl`; the filter popover has a small two-layer shadow. Palette floats less than a popover.
`ui-a-1440-09-palette.png` vs `ui-a-1440-12-settings-editor.png`
fix: one modal recipe for all three: overlay `bg-black/45` with no blur (or blur on all), surface
`ring-1 ring-foreground/10 shadow-[0_16px_48px_-12px_rgb(0_0_0/0.5)]`, radius 12px.

### F4 [minor] Start page heading ends with a detached "?"
where: start page h1, `src/routes/index.tsx:39-49`
evidence: reads "What should we build in [AW] acme-web-storefront-platform ⌄ ?" and "…without a project ⌄ ?"; the
chevron sits between name and "?", leaving a ~10px gap. `ui-a-1440-11-start-page.png`, `ui-a-900-01-empty.png`
fix: render `?` directly after the name span (`<span className="font-semibold">{name}</span>?`) and move the chevron
to the right of the "?" at `size-3.5 opacity-60`, or show it only on button hover.

### F5 [minor] Native select in the start-page composer next to styled selects
where: access-level control, `src/features/sessions/components/composer.tsx:81`
evidence: a Chrome/WebKit native `<select>` (24px, native arrow; up/down chevrons in the Tauri window) beside the
styled Claude/Codex toggle, while Settings uses the Radix `Select` for the same values. `ui-a-1440-11-start-page.png`,
`fix-a-11-tauri-window.png`
fix: Radix `Select` with `SelectTrigger size="sm"`: h-6, `text-[12px]`, `border-transparent bg-transparent
hover:bg-accent`, chevron `size-3.5`, matching the agent toggle height.

### F6 [minor] Icon strokes are heavier than the references
where: all lucide icons in title row, view switch, search row, top bar, tree chevrons
evidence: computed `stroke-width: 2px` on 12-16px icons next to 11-13px regular text; Cursor and T3 chrome icons
are ~1.5px and read lighter. `ui-a-zoom-01-titlerow-list.png` vs the T3 title bar reference
fix: `src/styles/globals.css`: `svg.lucide { stroke-width: 1.5 }` (keep 2 only where a 12px icon needs it, e.g.
row hover actions).

### F7 [minor] Rust: path-qualified calls and `use` imports take the variable colour
where: editor highlight style, `src/features/editor/utils.ts:42-72`
evidence: `tokio::fs::read(` and `String::from(` are #ef596f (variable) while `format!`, `.len()` and `Ok(` are
#61afef; `HashMap`, `Serialize`, `Deserialize` are red in `use` lines and yellow (#e5c07b) everywhere else.
`ui-a-zoom-editor-rs.png`
fix: configure the Rust language with `styleTags({ 'CallExpression/ScopedIdentifier/Identifier':
t.function(t.variableName), 'UseDeclaration//TypeIdentifier UseDeclaration//ScopedIdentifier/Identifier':
t.typeName })` so call sites read #61afef and imported types #e5c07b.

### F8 [nit] Filter popover opens with two "current" markers
where: `src/features/sidebar/components/project-filter.tsx:84`
evidence: "Add project…" carries the highlight on open while "All projects" carries the check.
`ui-a-900-06-filter.png`
fix: `<Command defaultValue={filter === null ? 'all projects' : …}>` so the highlight starts on the checked row.

### F9 [nit] Palette footer divider and radius are not concentric
where: `src/features/sidebar/components/new-session-palette.tsx:81,123`
evidence: the footer `border-t` stops 4px short of both edges (the Command's `p-1`); the 8px-radius search field
sits 8px inside an 11.2px outer radius. `ui-a-zoom-palette.png`
fix: footer `-mx-1 px-4` (edge-to-edge hairline); outer radius 16px, or the search field radius 4px.

### F10 [nit] Settings section heading aligns with nothing
where: `src/features/settings/components/settings-dialog.tsx:128,142`
evidence: heading `px-1` puts "Editor"/"Agents" 4px in from the card edge, while row titles sit 16px in.
`ui-a-zoom-settings.png`
fix: `px-4`, so the heading lines up with the row titles, as in the T3 settings reference.

### F11 [nit] Project gear is a sliders icon
where: filter popover row hover, `project-filter.tsx:1` (`Settings2Icon`)
evidence: the spec and the sidebar footer use a gear; this row shows horizontal sliders. `ui-a-1440-24-project-menu.png`
fix: `SettingsIcon` at `size-3.5`, the same glyph as the sidebar footer.

### F12 [nit] Fold markers always visible in the editor gutter
where: `src/features/editor/utils.ts:149` (`foldGutter()`)
evidence: "⌄" sits next to line numbers 6, 7, 12, 13, 15, 19, 21 at rest; Cursor shows fold markers only on
gutter hover. `ui-a-zoom-editor-rs.png`
fix: theme rule `.cm-foldGutter .cm-gutterElement { opacity: 0; transition: opacity 150ms }` and
`.cm-gutters:hover .cm-foldGutter .cm-gutterElement { opacity: 1 }`.
