# Website screenshots

Every product picture on the site is a real screenshot of the desktop or phone app, taken from a **demo profile**: a
separate data folder with three public sample projects and nothing private (spec `web/0061`). `shots.json` is the shot
list: each shot's id, page, device, what is open and its alt text. The site reads the same file, so a slot and its shot
share one id.

Until a shot is encoded, its slot on the site shows the HTML stand-in from `src/components/demos/`.

## 1. Seed the demo profile

```sh
pnpm --filter @mood-code/web shots:seed            # ~/mood-demo; MOOD_DEMO_DIR=... to put it elsewhere
pnpm --filter @mood-code/web shots:seed --dry-run  # print what it would do
pnpm --filter @mood-code/web shots:seed --reset    # start again from empty data and fresh clones
```

It clones `cors`, `itsdangerous` and `slugify` into `~/mood-demo/projects`, sets their commit author to "Mood Demo",
disables pushing, and creates `~/mood-demo/data` for `MOOD_CODE_DATA_DIR`. It refuses a folder that overlaps the real
Mood Code data or that it did not make. Then start the app on it with the command it prints.

## 2. Set the profile up (once, by hand)

- Settings → Appearance: the dark theme. Size the window to 1440×900 points:
  `osascript -e 'tell application "System Events" to tell process "Mood Code" to set size of front window to {1440, 900}'`.
- Add the three projects from `~/mood-demo/projects`.
- Run these threads, real agent turns, each in its project:
  - **cors**, Claude Code, Auto-accept edits: "Rate limit the preflight requests: at most 60 OPTIONS requests a minute
    per origin, answer 429 past it, and add a test."
  - **itsdangerous**, Codex, Supervised: "Fix the rounding of timestamps in TimestampSigner, run the tests, then push
    the branch." Leave its `git push` approval waiting; never allow it.
  - **slugify**, OpenCode: "Plan custom replacement maps per locale and write the plan to docs/plan.md."
  - A fourth thread on cors (any agent), finished, so the thread list shows four.
- Schedules: create Weekly dependency check, Nightly test run and Monday changelog from Use template, run the first
  one now, pause the third.
- Environments: pair a second computer named "Studio Mac" and add an SSH host named "build-box".
- Phone: the phone app in the iOS Simulator (dark mode), paired to this profile.

Before each capture, check that nothing shows a home path (`/Users/...`), an email address, an account name or a
project outside `~/mood-demo`. Retake rather than blur or crop.

## 3. Capture

Follow `shots.json`: desktop shots are the whole window with its shadow on a transparent ground (computer use: ⇧⌘4,
Space, click the window), phone shots the Simulator screen only (File → Save Screen). Save each as
`scripts/shots/captures/<id>.png`; the folder is git-ignored.

## 4. Encode

```sh
pnpm --filter @mood-code/web shots:encode           # every capture found
pnpm --filter @mood-code/web shots:encode hero      # one shot
```

It writes `public/shots/<id>-1x|2x.avif|webp` at the shot's display width and twice it, and records each shot's size
and version in `src/data/shot-manifest.json`. A slot with an entry there shows the picture instead of its stand-in.
Commit the encoded files and the manifest, not the captures.

When every shot is encoded, delete `src/components/demos/`, `hero-app.tsx` and `app-window.tsx` and the `standIn`
props that used them (spec `web/0061`, AC-1).
