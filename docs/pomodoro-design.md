# Pomodoro timer and first-time tour: design

**Date**: 2026-12-29. **Status**: built, except the two parts that wait for the music player. **App**: `apps/desktop`.

Mood Code gets a built-in pomodoro. A small timer in the title row counts down a focus. Then a blurred layer covers every Mood Code window and counts down the break. The break can be ended early by holding a button for 5 seconds. Lengths and the start mode are set in Settings, and nothing starts until the user presses start. The same plan adds a tour for first-time users. It is offered at the end of the setup and points at 7 parts of the real app, including the pomodoro and the music player. Everything here was decided with the owner in a `/grill-with-ui` interview (18 questions), except the list under "Decided while writing".

## Terms

- **Focus**: the working stretch of a pomodoro, counted down in the small timer. Avoid: session, work mode.
- **Break**: the resting stretch after a focus, with its own countdown. Avoid: relax time, pause.
- **Long break**: a longer rest that replaces the normal break after a set number of focuses. Avoid: big break.
- **Break layer**: the blurred, see-through cover shown over the app during a break. Avoid: lock screen, modal.
- **Start mode**: the Settings choice for the pomodoro: By hand (the default), When Mood Code opens, or Hidden. Avoid: autoplay.
- **Setup**: the four first-run screens that exist today: Look, Agents, First project and languages, Extras. Avoid: onboarding, wizard.
- **Tour**: the guided look at Mood Code's features for a first-time user. It explains, while the setup asks for choices. Avoid: tutorial, walkthrough.
- **Stop**: one step of the tour, about one feature. Avoid: slide, page.

## Why

The owner asked for a pomodoro that comes with Mood Code: a "little view" with an icon and a countdown, and a blurred layer over the whole app at break time. Ending the break early should take about 10 seconds of clicking or a small task, "but dont make them angry or taking too long". Focus and break lengths can be changed in Settings.

During the interview the owner added a tour for first-time users that shows the features, "include pomodora" and the music player.

## Locked decisions

### Settings has a start mode, and the default is By hand

The three values are **By hand**, **When Mood Code opens** and **Hidden**. The owner asked for these choices in their own words (Q1), then chose the default in Q4.

| Option | User experience | Technical correctness | Risk | Cost |
| --- | --- | --- | --- | --- |
| A. Start for everyone, ask once at the first break | good | good | good | good |
| B. Start for everyone, show the layer right away | mixed | good | poor | good |
| C. Ask in the setup, By hand for people who already have the app | good | mixed | good | good |
| **D. By hand is the default for everyone** | **good** | **good** | **good** | **good** |

A was the recommendation. It lost because the owner wants nobody to get a timer they did not start. B can cover the work of someone who never asked for a pomodoro. C adds a question to the setup. What D gives up is reach: many people won't find the timer by themselves. The tour's pomodoro stop helps with that.

### A break ends early by pressing and holding

A ring fills while the button is held. Letting go makes it drain back. Holding Space or Enter on the focused button does the same.

| Option | User experience | Technical correctness | Risk | Cost |
| --- | --- | --- | --- | --- |
| **A. Press and hold** | **good** | **good** | **good** | **good** |
| B. Click about 10 times | mixed | good | mixed | good |
| C. Type a short line | mixed | mixed | mixed | good |
| D. Click once, then wait 10 seconds | good | good | mixed | good |

B feels like a punishment and is hard on sore hands. C needs a line in every language. D stops fewer skips, because people click and look away.

### The layer covers every Mood Code window and nothing else

| Option | User experience | Technical correctness | Risk | Cost |
| --- | --- | --- | --- | --- |
| **A. Every Mood Code window** | **good** | **good** | **good** | **good** |
| B. Only the main window | mixed | poor | good | good |
| C. The whole screen, over every app | mixed | mixed | poor | good |

With B the user could keep coding in an editor window. C could cover a video call or a shared screen. Agents, terminals and schedules keep running behind the layer.

### When a break is over, the layer waits for a click

The layer says the break is over and shows **Start focus**, with a quieter **Stop for now** beside it. Both are normal clicks.

| Option | User experience | Technical correctness | Risk | Cost |
| --- | --- | --- | --- | --- |
| **A. Wait for one click** | **good** | **good** | **good** | **good** |
| B. The next focus starts by itself | good | poor | mixed | good |
| C. The timer goes idle | mixed | good | good | good |

B counts focus time while nobody is at the desk. With C people forget to start again. A costs one click per cycle.

### A break waits until the user stops typing

The small timer changes colour for the last minute. At zero the layer waits until typing stops, for 30 seconds at most.

| Option | User experience | Technical correctness | Risk | Cost |
| --- | --- | --- | --- | --- |
| A. The layer appears at once | poor | good | mixed | good |
| B. A colour change in the last minute, then the layer | mixed | good | good | good |
| C. B plus a card with Start break now and 5 more minutes | good | good | good | good |
| **D. B, and the layer waits for the typing to stop** | **good** | **mixed** | **good** | **good** |

C was the recommendation, but the owner chose D, so there is **no free delay** before a break. D's weakest axis is technical correctness: the timer sits at zero while it waits. It therefore shows the word **Break** and never `00:00`. A lands in the middle of a sentence, and B still can.

### An agent that needs the user shows as one quiet line

The layer shows a line such as **2 threads are waiting for you**. It can't be clicked. Mood Code's notifications about agents on this computer are held until the break ends.

| Option | User experience | Technical correctness | Risk | Cost |
| --- | --- | --- | --- | --- |
| **A. One quiet line, notifications held** | **good** | **good** | **good** | **good** |
| B. Nothing on the layer, notifications as usual | mixed | good | good | good |
| C. Answer approvals on the layer | mixed | poor | mixed | good |
| D. Nothing at all, notifications held | mixed | good | mixed | good |

B pulls the user back with sounds. C turns the break into work. D hides that an agent stands still. With A an approval can wait for a whole break, which the owner accepts. Notifications to a paired phone still arrive.

### The tour points at the real app

The app dims, one real part stays bright, and a small card beside it explains it, with Back, Next and Skip.

| Option | User experience | Technical correctness | Risk | Cost |
| --- | --- | --- | --- | --- |
| **A. Point at the real app** | **good** | **mixed** | **mixed** | **good** |
| B. One window with pictures | mixed | good | mixed | good |
| C. A checklist in the sidebar | good | mixed | good | good |

A's weakest axes are technical correctness and risk, meaning it could break: a stop can point at a part that is hidden or was moved. A stop whose part is missing is skipped. B's pictures go out of date with each design change. C asks the most of a new user.

## Routine choices

- **Place of the small timer**: the title row, right side, next to the split and panel buttons. Idle, it is only an icon. Running, it shows an icon for focus or break and the countdown.
- **Hold length**: a setting of 3, 5 or 10 seconds, starting at 5. The recommendation was 5 with no setting.
- **Lengths**: focus 25 minutes, break 5, long break 15 after every 4 focuses. All four can be changed and the long break can be turned off.
- **Clicking the timer**: idle, it starts a focus. Running, it opens a menu with **Pause**, **Start break now**, **Stop** and **Pomodoro settings**. Paused, the menu has **Resume** in place of Pause.
- **Sleep during a focus**: a sleep at least as long as the break that is due counts as that break, and the timer is idle on return. After a shorter sleep the countdown carries on from the real time. The unfinished focus does not count toward the long break; a sleep that took the place of a long break starts the count again.
- **Signals**: a system notification when a break starts while Mood Code is in the background, and a soft sound when a break ends. One switch turns the sound off.
- **Music**: a switch **Pause music during breaks**, off by default. The recommendation was no switch.
- **Look of the layer**: a cup icon, the countdown, the word Break and one short tip that changes each break, such as "Look at something far away". The tip does not move.
- **When the tour starts**: the end of the setup offers **Take the tour** and **Start working**. New thread opens after the tour. The tour can be started later from the Help menu and the command palette. People who update are not asked.
- **What the tour shows**: 7 stops only: projects and threads, new thread, editor and terminal, Inbox, pomodoro, music player, command palette. The recommendation was to add a list of all other features at the end, and the owner chose the short tour alone.

### Decided while writing

Nobody asked the owner about these. Change any of them before the build starts.

- Settings get their own page, **Pomodoro**, in the App group after Sidebar. A length is a whole number of minutes: focus 5 to 180, breaks 1 to 60, long break after 2 to 10 focuses. A changed length applies from the next stretch.
- "Typing has stopped" means 2 seconds without a key press in any Mood Code window. The break countdown starts when the layer appears.
- When the hold finishes, the next focus starts at once. The skipped break still counts as taken when counting toward the long break.
- The running timer is not saved. After a restart it is idle, or starts a new focus with When Mood Code opens. The count toward the long break starts again.
- Choosing Hidden while a timer runs stops it. The pomodoro commands also leave the command palette.
- When Mood Code opens never starts a focus during the setup or the tour.
- While the layer is up, the app's shortcuts and menu commands do nothing, except Quit, Hide and closing or minimising a window.
- With Reduce motion on, the ring still fills, because it shows progress, but the layer appears without a fade.
- The editor-and-terminal stop points at the panel buttons in the title row, so the tour never opens or closes a panel.
- Quitting, and closing a window with unsaved files, stops the pomodoro and ends the tour, because their questions would
  sit under the layer out of reach.
- Stop also starts the count toward the long break again.
- Held notifications arrive without their own sound, and only the newest one for each thread.
- Escape and Skip both end the tour. New thread then opens if the setup would have opened it.

## How it fits the code

- **One owner.** The timer runs in the main window, which stays alive in the tray after it is closed. Editor windows get its state through a new event and show the layer. They report the last key press, and a finished hold or a click on the layer, back to the main window. `state-sync` carries settings only, so it is not the right event for this.
- **Time.** Store the time at which the stretch ends and work out what is left from the clock. Do not subtract one per tick. A gap between ticks that is much longer than a tick is a sleep.
- **State.** One state at a time: `idle`, `focus`, `paused`, `waitingForTyping`, `break`, `breakOver`. Keep the moves between them as pure functions with tests, as `features/jobs/engine.ts` does.
- **Files.** `src/features/pomodoro/` and `src/features/tour/`. The settings are new fields in the `Settings` type. All text goes through Lingui, with German.
- **The layer** is drawn above dialogs and toasts. It takes the focus and keeps Tab inside, and gives the focus back to where it was.
- **The tour** is a list of stops, each with a text and the name of a marked element. The music player's change adds the mark for its own stop.
- **Build order**: 1. timer, menu and settings. 2. the break layer in all windows. 3. notifications, sound and held notices. 4. the tour. The music switch and the music stop come with the music player.

## Verified facts

Read in the code on 2026-12-29 at commit `5fb2fb60`.

- The title row (`features/shell/components/title-row.tsx`) is on every page of the main window except `/setup`. Editor windows (`features/ide-window`) have no title row, so they show no small timer.
- Closing the main window hides it to the tray, and its web view keeps running. `backgroundThrottling` is `disabled` for it.
- Only the main window saves `state.json`. Settings and keybindings reach the other windows on `state-sync`.
- `finishSetup` in `features/setup/utils.ts` opens the New thread dialog when a project was chosen. The tour's offer has to come before that call.
- The setup can already be opened again with the command `general.openSetup`, and the menu bar has a Help menu.
- The Dock badge already counts the threads that need the user (`threadsNeedingInput`). The quiet line can use the same count.
- There are 7 notification sounds and None, with a volume. One of the sounds is called Soft.
- Hold ⌘Q to quit takes 1 second.
- The app has no check for whether the user is at the keyboard.
- The music player exists only as the proposed spec `docs/specs/desktop/0098-sidebar-music-player.md`. That file is git-ignored and is in the main checkout. No worktree has code for it.

## Risks

- **The layer could trap the user.** If the main window's page crashes, an editor window could keep its layer. An editor window therefore drops the layer by itself after a minute without word from the main window, which repeats its state every 10 seconds.
- **Editor windows get no warning.** The colour change is only in the main window. Someone working in an editor window sees the layer without a hint, though never while typing.
- **Blur can be slow** over a large window with a running terminal behind it. This was not measured. The fallback is a more opaque layer without blur.
- **The tour can break silently** when a marked part is renamed. `features/tour/constants.test.ts` checks that each stop's
  mark exists.
- **Pause has no limit**, so it can be used to avoid breaks. That is accepted, because Stop is just as easy.
- **The tour shows 7 features, not all of them.** Agent Hub, Memory, Automations, Jobs, Plugins, voice and the phone app have no stop.

## Deferred

No question was deferred. Two parts wait for the music player from spec 0098: its tour stop and the **Pause music during breaks** switch. The phone app was not discussed and is not part of this plan.

## Open threads

None.
