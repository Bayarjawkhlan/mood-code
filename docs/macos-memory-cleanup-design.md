# macOS memory cleanup plan

On a 16 GB Mac, memory use sat at 12.4 GB with 2.74 GB of swap. The cause was not Mood Code's desktop app (about 215 MB after a restart). It was the iPhone Simulator stack (about 3 GB), Ardia (about 1.8 GB), dev background processes (0.6 to 1 GB) and a handful of small services. This plan settles what to quit, what to turn off and what to keep.

## Terms

- **Simulator stack**: the iPhone Simulator plus every iOS process it runs: SpringBoard, the poster extensions, MobileCal, and the dev build of the MoodCode phone app. *Avoid:* "Mac services".
- **Swap**: memory macOS moved to disk because RAM ran out. It is the main reason the Mac feels slow. *Avoid:* "cache".

## Why

"There are so many servers, apps and services, such as Siri, using memory, and I don't use them." The goal is to bring memory pressure down and stop the Mac from swapping, without losing work or tabs.

## Locked decisions

### Run the iPhone Simulator only while testing the phone app

| Option | UX | Correctness | Risk | Cost |
| --- | --- | --- | --- | --- |
| **A. Only while testing, then `xcrun simctl shutdown all`** | good | good | good | good |
| B. Keep it booted all day | mixed | mixed | poor | poor |
| C. Test on a real iPhone only | mixed | good | good | good |

**Decision: A.** This is the largest saving, about 3 GB, and on its own it is enough to stop most swapping. B keeps 3 GB tied up to save a 20-second boot. C is just as good on memory but slower to iterate with Expo. The cost of A is waiting for that boot every time you test.

### Ardia: turn on Memory Saver

| Option | UX | Correctness | Risk | Cost |
| --- | --- | --- | --- | --- |
| **A. Memory Saver discards idle tabs** | mixed | good | good | good |
| B. Close tabs by hand and bookmark the rest | poor | good | good | good |
| C. Leave it alone | good | mixed | mixed | poor |

**Decision: A.** Memory Saver deletes no tabs, folders or saved tabs. A discarded tab stays in place and reloads when you click it. The only loss is unsaved input on that page, such as a half-typed form. Add sites that must stay live to its exception list. B depends on you remembering to do it. C leaves around 1.8 GB in use.

### Dev background processes: a `devclean` script

| Option | UX | Correctness | Risk | Cost |
| --- | --- | --- | --- | --- |
| A. Stop each one by hand | mixed | good | good | good |
| B. Leave them running | good | mixed | mixed | poor |
| **C. One `devclean` command** | good | good | mixed | good |

**Decision: C.** It stops watchman (`watchman shutdown-server`, about 258 MB), Metro and other Expo `node` processes, and idle `claude` sessions, about 0.6 to 1 GB in all. Each one starts again on the next `expo start`. The risk is a script that matches too broadly and kills a `node` process you still need, so it must match exact process names and command lines.

## Routine choices

- Turn off Siri and Apple Intelligence (System Settings → Apple Intelligence & Siri). This saves roughly 100 to 300 MB and can be switched back on any time.
- Review System Settings → General → Login Items & Extensions once and turn off anything not used daily.

## Verified facts

- The 702 MB "MoodCode" process (PID 34191) is the phone app's dev build running in the iOS Simulator, not the desktop app.
- The SpringBoard, Siri (226 MB), MobileCal, NewsToday2 and *PosterExtension* rows were Simulator processes.
- `tauri://localhost` is the desktop app's webview in release builds too. It does not mean dev mode.
- The desktop webview grew from about 124 MB to 543 MB during one session, mostly in the JS heap ("WebKit Malloc").
- Ghostex was moved to the Trash, but its tray helper (`ghostex-tray`, PID 60759) is still running from the old bundle path.

## Risks

- A discarded Ardia tab loses unsaved form input.
- A loose `devclean` pattern could kill an unrelated `node` process.

## Deferred

- The Mood Code desktop webview's growth (124 MB to 543 MB in one session). Reopen if it climbs again: take a heap snapshot in Safari Web Inspector and find which store holds the data.

## Open threads

- Stop the leftover Ghostex tray process (`kill 60759`, or restart the Mac), then check Login Items and `~/Library/LaunchAgents` for any Ghostex entry that might start it again.
