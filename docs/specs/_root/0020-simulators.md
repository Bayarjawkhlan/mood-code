# 0020. Simulators: iOS simulators and Android emulators

**Date**: 2026-12-07
**Status**: Implemented
**UI**: yes

## Summary

Settings → Simulators shows whether Xcode's `simctl` and the Android SDK (`emulator`, `adb`) are found, with their
versions and how to get them when they are not, and lists every iOS simulator and Android virtual device with its
state. An **Open simulator** button in the top bar, a command-palette command and a Window menu item open a picker;
picking a device boots it and shows it in its own window (Simulator.app, or Device Hub from Xcode 27, for iOS; the
emulator's window for Android), never in Mood Code's main window. Running devices can be shut down, and a shut-down iOS simulator can be erased after
a confirm.

## Context

The owner's request of 2026-12-07, with T3 Code screenshots of its Settings → Devices page:

- **R22**: "For mobile development, add these settings and make it possible to open a simulator. When a simulator
  opens, it should not open in the main window: open another window for the selected iOS or Android simulator. So add
  a button for opening a simulator, or do it the way T3 Code's devices work."

T3 Code's page (screenshots `389e5580-…-19e54e48`, `-8adde1b1`, `-62f47b59`, `-a94b50bc`) has two switches, **Use
devices** ("Open simulators and emulators in the Device panel", with its hub version) and **Agents can use devices**
("New agent sessions can open and drive these devices", with the `agent-device` version or "Not installed"), and a
**Device sources** list: **Local simulators** plus **Add source** → *Machine over SSH* (name, SSH target, test
connection) or *Expo Simulators* (Expo token, project, session limits). The screenshots never show the Device panel
itself.

The section is named **Simulators**, not Devices: "Devices" is kept for a later feature that pairs a real phone.
Term: **Simulator** in `GLOSSARY.md`. Reuses spec 0019's pattern: Rust probes the tools, the frontend owns labels and
links, and anything that installs runs in a visible terminal tab (spec 0013's `openCommandTab`).

## Requirements

**User stories**:
- As a mobile developer, I want to open an iPhone simulator or an Android emulator from Mood Code without switching to
  Xcode or Android Studio.
- As a developer on a Mac without Xcode or the Android SDK, I want to see what is missing and how to get it.
- As a developer with many simulators, I want to see which are running and shut them down.

**Acceptance criteria**:
- **AC-1 Section**: Settings → Simulators (group Agents, after Source control) has, in order: **Tools** (an Xcode row
  and an Android SDK row, with a re-check button in the group header), **iOS simulators**, **Android emulators**, and
  **Options** (the switches of AC-9). Search finds it by simulator, emulator, xcode, simctl, android, avd, adb, ios,
  iphone, ipad.
- **AC-2 Xcode row**: ready shows `Xcode 27.2` and the developer folder; missing shows why (no developer tools; only
  the Command Line Tools, which have no simulators; or the error `xcrun` printed) and a **Get Xcode** button that
  opens Xcode's App Store page. Mood Code never runs `xcrun` when `xcode-select -p` names no existing folder, so the
  macOS "install developer tools" dialog never appears.
- **AC-3 Android SDK row**: ready shows `emulator 37.3.9.0`, `adb 35.0.2` (or "adb not found: device states and Shut
  down are unavailable") and the SDK folder; missing says so, with **Install** (`brew install --cask
  android-studio` in a terminal tab, re-checked when the command ends) when Homebrew exists, else **Get Android
  Studio** (its download page). The SDK is looked up in `ANDROID_HOME`, `ANDROID_SDK_ROOT`, the platform's default
  Android Studio folder, then the PATH and the usual Homebrew folders.
- **AC-4 Device lists**: iOS simulators come from `xcrun simctl list devices --json` (available ones only), grouped by
  runtime, newest first (`iOS 27.0`, `tvOS 27.0`), with running devices in a **Running** group at the top; only the
  newest runtime of each platform is expanded. Android virtual devices come from `emulator -list-avds`, named by their
  `avd.ini.displayname`, with their API level (`API 35`), and running when `adb devices` lists an emulator whose
  `emu avd name` matches. Each row: a phone, tablet, watch, TV or headset icon, the name, the runtime, a state badge
  (Booted, Booting, Shutting down; nothing when shut down) and its actions. An empty list says how to add one
  (Xcode → Settings → Components with a **Get iOS runtime** button running `xcodebuild -downloadPlatform iOS` in a
  terminal tab; Android Studio → Device Manager).
- **AC-5 Open**: **Open** on a row, or picking it in the picker, boots the device and shows it in its own window. iOS:
  `xcrun simctl boot <udid>` (an already booted device is fine), then `open -a <developer dir>/Applications/
  Simulator.app --args -CurrentDeviceUDID <udid>`, which brings Simulator.app forward. Xcode 27 has no Simulator.app:
  its **Device Hub** (`Contents/Applications/DeviceHub.app`) is opened instead with `open -a`, and the toast says the
  device is booted and to pick it under Available in Device Hub's sidebar. Android: `emulator -avd
  <name>` (with `-no-snapshot-load` when cold boot is on), detached in its own process group so it outlives a Mood
  Code quit, its output written to a log file in the temp folder; if it exits within 3 s the error shows the log's
  last lines. An Android device that is already running is not started twice: the toast says it is already open.
  While opening, the row and the picker item show a spinner and a toast reports progress, then success or the error.
- **AC-6 Picker**: the top-bar button (phone icon, "Open simulator", beside Usage), the command **Open simulator…**
  (category General, no default keys, bindable in Settings → Keybindings) and **Window → Open Simulator…** open one
  searchable dialog listing every device by platform and runtime, running ones first, each with its state. Enter or a
  click opens the device (AC-5) and closes the dialog. With no tools it says what is missing and links to Settings →
  Simulators.
- **AC-7 Shut down**: a running device's row has **Shut down**: `xcrun simctl shutdown <udid>` for iOS, `adb -s
  <serial> emu kill` for Android. No confirm: nothing is lost that the device would not lose on its own.
- **AC-8 Erase**: a shut-down iOS simulator's row menu has **Erase…**; a confirm dialog names the device and says all
  its apps, data and settings are deleted; only then `xcrun simctl erase <udid>` runs. Android has no Erase.
- **AC-9 Options**: two switches, persisted in settings: **Open simulator button in the top bar** (`simulatorsInTopBar`,
  default on; the command and menu item stay) and **Cold boot Android emulators** (`simulatorColdBoot`, default off).
- **AC-10 Platforms**: on macOS both platforms show. Elsewhere the Xcode row, the iOS list and iOS picker items are
  hidden; Android works when its SDK is found.
- **AC-11 Safety**: device ids reach a process only as arguments after validation (a UUID for iOS, `[A-Za-z0-9._-]`
  not starting with `-` for Android), never through a shell. Mood Code installs nothing on its own: Install and Get iOS
  runtime run only when clicked, in a visible terminal tab.
- **AC-12 Isolation for tests**: in debug builds only, `MOOD_CODE_FAKE_SIM_DIR=<dir>` makes every tool lookup
  (`xcode-select`, `xcrun`, `open`, `emulator`, `adb`, the AVD folder `<dir>/avd`) use `<dir>` only, so an empty
  folder shows both tools missing and fake scripts stand in for real ones.

## Options considered

### Option 1: Native windows (Simulator.app and the emulator's own window)

Boot the device and let its own app show it.

**Pros**: full input, rotation, hardware buttons, screenshots and recording as Apple and Google ship them; nothing
streams through the web view; the window is separate from Mood Code's by construction.
**Cons**: the window is not Mood Code's; an already running Android emulator cannot be brought forward without
Accessibility permission.

### Option 2: A Mood Code window that mirrors the device

A second Tauri window that shows frames from `xcrun simctl io <udid> screenshot` (and `adb exec-out screencap -p`
for Android), polled.

**Pros**: one app; the window could sit beside the editor with Mood Code's chrome.
**Cons**: each frame is a new process writing a full PNG: measured on this Mac (iPhone 16e, iOS 18.3), 0.7–1.5 s
and 2.5 MB per frame, so about one frame a second with a second of lag. `simctl` has no input API (touch needs Facebook's `idb` or private frameworks), so
the mirror is read-only: to tap the app the user still needs Simulator.app. Android would need `scrcpy` for a usable
stream, another install. A second window also brings its own capability file, lifecycle and CSP review.

### Option 3: A Device panel inside the main window (T3 Code's "Device panel")

**Cons**: the owner asked for the simulator not to open in the main window.

## Decision

**Chosen option**: Option 1, native windows. A read-only mirror at one frame a second is worse than the window
Simulator.app already opens next to Mood Code, and input is not reliable without new tools, so the mirror is left for
a follow-up if `idb` or a streaming API becomes acceptable.

**Decisions made without the owner** (asleep, full permission):
- **Name**: Simulators everywhere (section, button, command, menu); Android devices are called emulators in text.
- **T3 Code's switches**: **Use devices** becomes **Open simulator button in the top bar**: the feature has no cost
  when unused, so the switch only hides the button. **Agents can use devices** is left out: it needs an agent-side
  tool (`agent-device`) Mood Code does not have; follow-up. **Device sources** (SSH machines, Expo cloud simulators)
  are left out: remote and paid sources belong with the later Devices feature. **Cold boot Android emulators** is
  added because a broken quick-boot snapshot is the usual reason an emulator will not start.
- **Button place**: the top bar's right cluster (which moves into the right sidebar's header when it is open), beside
  Usage, so it is reachable from every page; the menu item goes in **Window**, where Xcode keeps Devices and
  Simulators.
- **No caching**: tools and devices are read when Settings → Simulators or the picker opens, and after each action;
  each read is a few short processes.
- **States**: iOS from `simctl` (Booted, Booting, Shutting Down, Shutdown); Android booted when `adb` lists the
  emulator as `device`, booting when `offline`. Without `adb` Android states are unknown and Shut down is hidden.
- **Erase is iOS only, and only when shut down**: `simctl erase` refuses a booted device, and Android's
  `-wipe-data` is a boot flag, not a separate action.
- **Devices outlive Mood Code**: quitting Mood Code does not shut down what it opened; they are the user's devices,
  as when opened from Xcode.
- **Xcode 27's Device Hub**: Device Hub replaced Simulator.app and opens on its last selected device. It registers a
  `devices://` URL scheme whose parameters (`deviceIdentifiers`, `actions` = open, select, showInspector) were found in
  its framework, but no URL form tried on 2026-12-07 changed the shown device, and Apple documents none. So Mood Code
  boots the device and brings Device Hub forward; the booted device is first under Available. Revisit when Apple
  documents a way to show a device.
- **Install paths**: Xcode only through the App Store page (Mood Code never runs an Xcode installer); Android Studio
  through Homebrew's cask in a terminal tab, like spec 0019's providers; an iOS runtime through `xcodebuild
  -downloadPlatform iOS` in a terminal tab.

**Implementation skills**: `tauri-v2` · `rust-async-patterns` · `shadcn` (`.agents/skills/`)

## Rationale

Simulator.app and the Android emulator already open a window of their own, outside Mood Code's main window, with every
input path working; the owner's requirement is met by booting the right device and asking the right app to show it.
Probing in Rust keeps the stub-`xcrun` guard (spec 0019's lesson) where processes start, and keeps the fake tool
folder next to the lookups so no real device or install is touched in tests.

## Feature design

**Data model**: settings gain `simulatorsInTopBar: boolean` (default true) and `simulatorColdBoot: boolean` (default
false); booleans persist through `persist.ts`'s default-typed copy, so no state version bump. Transient (not
persisted): the tool status, the two device lists, the ids being opened or shut down, and whether the picker is open.

**State transitions** (a device): `shutdown → booting → booted` (Open), `booted → shuttingDown → shutdown` (Shut down),
`shutdown → shutdown` (Erase, iOS).

**IPC**:

| Command | Inputs | Output | Errors |
|---|---|---|---|
| `simulator_tools` | | `{ ios: IosTool, android: AndroidTool, homebrew }`; `IosTool`: `ready { xcode, developerDir }`, `missing { reason: noDeveloperTools\|commandLineToolsOnly\|broken, detail }`, `unsupported`; `AndroidTool`: `ready { sdk, emulatorVersion, adb, adbVersion }`, `missing { install }` | |
| `simulator_devices` | platform: `ios\|android` | `Array<SimDevice>`: `{ platform, id, name, runtime, state: shutdown\|booting\|booted\|shuttingDown\|unknown, kind: phone\|tablet\|watch\|tv\|headset }`, sorted runtime newest first, then name | tool missing; `simctl` or `emulator` failed |
| `simulator_open` | platform, id, coldBoot | `opened` \| `openedInDeviceHub` \| `alreadyRunning` | invalid id; boot or launch failed (with the tool's message) |
| `simulator_shutdown` | platform, id | | invalid id; not running; tool failed |
| `simulator_erase` | id (iOS) | | invalid id; device booted; tool failed |

**Value sourcing**:

| Action | Value | Source |
|---|---|---|
| Xcode row | version | `xcrun xcodebuild -version`, first line minus `Xcode ` |
| Xcode row | developer folder | `xcode-select -p` |
| Android row | versions | `emulator -version` first line; `adb version` line `Version …` (build suffix dropped) |
| iOS row | runtime | the runtime key `com.apple.CoreSimulator.SimRuntime.iOS-27-0` → `iOS 27.0` (`xrOS` → `visionOS`) |
| iOS row | kind | `deviceTypeIdentifier` (iPad, Apple-Watch, Apple-TV, Vision, else phone) |
| Android row | name, API, kind | `<avd home>/<name>.ini` `path=` → `config.ini`: `avd.ini.displayname`, `image.sysdir.1` `android-NN`, `tag.id` (tv, wear) and `hw.device.name` (tablet) |
| Android row | running | `adb devices` serials `emulator-*`, `adb -s <serial> emu avd name` first line |

**Key invariants**:
- `xcrun` runs only after `xcode-select -p` names an existing folder.
- Every id is validated before it reaches a process; arguments never pass through a shell.
- The fake hook is read only in debug builds (`cfg!(debug_assertions)`).

**Security model**: no user-typed text reaches a process; device ids come from the tools' own lists and are validated
again in Rust. No network, no tokens.

**Critical test scenarios**:
- Rust unit: `simctl list devices --json` captured from this Mac parses into devices with runtimes, kinds, states,
  sorted newest first; unavailable devices dropped, verifies **AC-4**.
- Rust unit: `emulator -list-avds` output with log noise, AVD `config.ini` files, `adb devices` and `emu avd name`
  output, verifies **AC-4**.
- Rust unit: version parsing for Xcode, emulator, adb, verifies **AC-2**, **AC-3**.
- Rust unit: id validation rejects `-flag`, paths and spaces, verifies **AC-11**.
- Rust unit: an empty fake folder reports both tools missing without running anything; fake `xcrun`/`emulator`/`adb`
  scripts report ready and list devices; open and shut down call the fake scripts with the right arguments, verifies
  **AC-2**, **AC-3**, **AC-5**, **AC-7**, **AC-12**.
- App (isolated debug build): Settings → Simulators lists the real devices; open one iPhone and one Android emulator
  from the picker, each in its own window; shut both down; empty fake folder shows the missing state, verifies
  **AC-1**–**AC-7**, **AC-9**.

## Build plan

1. Spec, glossary term, **AC-1**–**AC-12**.
2. `simulators.rs`: tool lookup and fake hook, probes, device parsing, open, shut down, erase, unit tests,
   **AC-2**–**AC-5**, **AC-7**, **AC-8**, **AC-10**–**AC-12**.
3. `ipc.ts` types and wrappers; `features/simulators/` store, utils (load, open, shut down, erase, install in
   terminal, the command), constants (labels, links).
4. Settings → Simulators section, two settings, **AC-1**–**AC-4**, **AC-8**, **AC-9**.
5. Picker dialog, top-bar button, Window menu item, **AC-6**.
6. Verify in an isolated debug build (port 1449, temp data dir, `/tmp/mood-target-sim`).

## Verification (2026-12-07)

- Rust: 12 unit tests on captured `simctl list --json devices`, `emulator -list-avds`, AVD `config.ini`, `adb devices`
  and version output, and on fake `xcode-select`, `xcrun`, `open`, `emulator` and `adb` scripts.
- Real tools on the owner's Mac (Xcode 27.2, emulator 37.3.9.0, adb 35.0.2), through a temporary test calling the
  module: iPhone 16e (iOS 18.3) booted in 0.7 s and Device Hub opened; Medium Phone API 35 opened in its own window
  ("Android Emulator - Medium_Phone_API_35:5554") and showed Booted in 13 s; opening it again returned
  `alreadyRunning`; Shut down stopped both. Nothing else was booted, and Device Hub was quit afterwards.
- UI: the Mac's screen was locked, so the debug build's web view did not paint and its clicks did not land. The
  frontend was rendered in headless Chromium against the port 1449 dev server with `invoke` answered by the JSON the
  real commands returned (and a missing-tools set): picker, search, open toast, settings section, erase confirm,
  missing state. The menu item **Window → Open Simulator…** was confirmed in the debug build's menu bar.

## Consequences

**Positive**:
- Opening a simulator is one click from anywhere in Mood Code, in its own window.
- A Mac without Xcode or the Android SDK says what is missing instead of failing.

**Negative / tradeoffs**:
- The device window is Simulator.app's, Device Hub's or the emulator's, not Mood Code's; no in-app mirror.
- With Xcode 27 the user picks the booted device in Device Hub's sidebar.
- An Android emulator that is already running cannot be brought forward.
- Android states need `adb`, which starts its server daemon on first use (as Android Studio does).

**Neutral**:
- One more button in the top bar, which the first switch hides.

## Follow-up

- [ ] Agents can use simulators (an MCP tool to tap, type and screenshot), once a reliable input path is chosen.
- [ ] A Mood Code mirror window, if `idb` or a streaming API becomes acceptable.
- [ ] Devices: pairing a real phone; remote device sources (SSH, Expo).
