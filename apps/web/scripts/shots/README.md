# Website screenshots

Every product picture on the site is a real screenshot of the desktop or phone app, taken from a **demo profile**: a
separate data folder with three public sample projects and nothing private (spec `web/0061`). `shots.json` is the shot
list: each shot's id, page, device, what is open and its alt text. The site reads the same file, so a slot and its shot
share one id, and the build fails for a shot with no encoded files.

## 1. Seed the demo profile

```sh
pnpm --filter @mood-code/web shots:seed            # /Users/Shared/mood-demo; MOOD_DEMO_DIR=... to put it elsewhere
pnpm --filter @mood-code/web shots:seed --dry-run  # print what it would do
pnpm --filter @mood-code/web shots:seed --reset    # start again from empty data and fresh clones
```

It clones `cors`, `itsdangerous` and `slugify` into `/Users/Shared/mood-demo/projects`, sets their commit author to
"Mood Demo", and creates `/Users/Shared/mood-demo/data` for `MOOD_CODE_DATA_DIR`. The folder sits outside the home
folder because tool cards show absolute paths. `cors` comes from the owner's private `mood-demo-cors` repo (through
`gh`), so the Git shot can show a real pull request; the other two push to local bare copies in `remotes/`. Each clone
gets an `AGENTS.md` and Claude Code settings that keep the owner's global instructions and hooks out of the threads. It
refuses a folder that overlaps the real Mood Code data or that it did not make.

Start the app with the command it prints. It sets `MOOD_CODE_MACHINE_NAME` so the phone app shows a neutral computer
name. Start a built app by its binary, never with `open -a`, which can start it on the real profile.

## 2. Set the profile up (once, by hand)

- Settings → Appearance: the GitHub Dark Default theme. Size the window to 960×600 points (the hero: 1426×900):
  `osascript -e 'tell application "System Events" to tell process "Mood Code" to set size of front window to {960, 600}'`.
- Add the three projects from `/Users/Shared/mood-demo/projects`.
- Run these threads, real agent turns, each in its project:
  - **cors**, Claude Code, Auto-accept edits: "Rate limit the preflight requests: at most 60 OPTIONS requests a minute
    per origin, answer 429 past it, and add a test." Commit it on `preflight-rate-limit` and open its pull request.
  - **cors**, Claude Code: "Explain how the origin option is matched against a request…". Capture the Working shots
    while it writes.
  - **itsdangerous**, Codex, Supervised: "Fix the rounding of timestamps in TimestampSigner, run the tests, then commit
    the fix on a new branch named fix-timestamp-rounding and push it with git push -u origin fix-timestamp-rounding."
    Leave its `git push` approval waiting; never allow it.
  - **slugify**, OpenCode: "Plan custom replacement maps per locale and write the plan to docs/plan.md."
- Schedules: three schedules (Weekday repo audit, Release readiness, Daily change review), the last one paused.
- Providers: turn Gemini CLI and Muse Code off unless they are signed in; the picker marks a provider that is not.
- Environments: start a second copy of the app with its own `MOOD_CODE_DATA_DIR` and `MOOD_CODE_MACHINE_NAME="Studio Mac"`
  and pair it. The port in its `remote.json` must differ from every other running copy's, the owner's own app included.
  An SSH host is left out (spec `web/0064`).
- IDE terminal: run `PROMPT='%1~ %# '; clear` before `npm test`, so the prompt shows no account or computer name.
- Phone: the phone app in the iOS Simulator (dark mode), paired to this profile, with the status bar fixed:
  `xcrun simctl status_bar <device> override --time 9:41 --batteryState charged --batteryLevel 100 --cellularMode active --cellularBars 4 --wifiBars 3 --dataNetwork wifi`.

Before each capture, check that nothing shows a home path (`/Users/<name>/...`), an email address or a project outside
the demo folder. Two things are allowed (spec `web/0063`): the Usage shot's real totals, which come from the agents'
logs in the home folder, and the owner's GitHub login on the demo pull request. Retake rather than blur or crop.

## 3. Capture

Follow `shots.json`. Desktop shots are the whole window with its shadow on a transparent ground
(`screencapture -l <window id>`, or ⇧⌘4, Space, click the window). Phone shots are the Simulator screen only (File → Save Screen). Save each as `scripts/shots/captures/<id>.png`; the
folder is git-ignored. The owner looks at every capture before it is encoded.

## 4. Encode

```sh
pnpm --filter @mood-code/web shots:encode           # every capture found
pnpm --filter @mood-code/web shots:encode hero      # one shot
```

It cuts a desktop capture to the window's opaque pixels (the site draws its own border and shadow), applies the shot's
`crop` or `narrow` box from `shots.json` in window points, and writes `public/shots/<id>-1x|2x.avif|webp` at the shot's
display width and twice it. `src/data/shot-manifest.json` records each shot's size, corner radius, version and the
desktop app version; `pnpm release` reads that app version and says when a release is ahead of the shots. After
encoding `hero`, run `pnpm --filter @mood-code/web og` to redraw the share image `public/og.jpg` from
`scripts/og/card.html` (needs Google Chrome, or `CHROME` set to its binary). Commit the encoded files, the manifest and
`og.jpg`, not the captures.
