# Mood Code: product

An open-source, desktop-only app (not monetised) that puts three tools in one lightweight window:

1. An agent harness for coding agents (Claude Code, Codex, OpenCode, Gemini CLI, Muse Code and any ACP agent), like T3 Code but smaller
   in scope.
2. A code editor with Zed's feel: file tree, tabs, built-in themes plus imported VS Code themes, no extension
   marketplace.
3. A Warp-style terminal (no AI) with command suggestions from a local history.

Problem: developers run an agent harness and a separate editor side by side, usually two Electron apps and two
Chromium runtimes. One Tauri app cuts that memory.

## What works today (desktop specs 0002–0016, 0018–0020, 0022, 0024, 0057, desktop/ui/0001–0010, 2026-12-11)

- **Setup** (spec 0095): a start without any saved state opens four screens in place of the shell, with Back, Skip,
  Continue and "Step n of 4"; whoever has or had a state never sees them by themselves. **Look**: the themes, applied
  at once, and light, dark or system. **Agents**: Claude, Codex and every agent found here with its state and an
  Install or Sign in button, which runs the shown command in a terminal docked in the setup; then default agent, model
  and access level. **First project and languages**: a folder, whose file names alone are read (8 levels, 20,000
  entries and 2 seconds at most) to tick its language plugins with their sizes; without one, five common languages,
  unticked. **Install and continue** downloads them in the background. **Extras**: GitHub, the other services,
  AI suggestions with the user's own key, a speech model, the microphone, dictate anywhere and a test notification. Every choice is saved when it is made, in the setting
  itself; a quit on a screen goes on there at the next start. Leaving it any other way, or a thread or another project,
  ends that: **Continue setup** then waits at the foot of the sidebar until it is finished or skipped. Languages still to
  install go on at the next start. Nothing downloads, signs in or asks for a permission before its
  button is pressed. It ends with **Take the tour** or **Start working**, and then in the New thread dialog for the project,
  or in the Inbox. **Settings → General → Open
  setup**, Help → Open Setup and the command palette open it at the same place, or at the first screen once it is done, and
  change nothing by doing so.
- **Tour** (`docs/pomodoro-design.md`): the app dims, one real part of it stays bright, and a card beside it explains it, with Back,
  Next and Skip. Seven stops: projects and threads, new thread, the panel buttons, Inbox, the pomodoro, the music player and the command
  palette. A stop whose part is not on screen is left out. The setup offers it on its last screen, and New thread opens
  after it; Help → Take the Tour and the command palette open it again. Nobody who updates is asked.
- **Pomodoro** (`docs/pomodoro-design.md`): a timer button in the title row starts a **focus** and then counts it down; a click opens Pause, Start
  break now, Stop and Pomodoro settings. The last minute has another colour. At the end a blurred **break layer** covers
  every Mood Code window as soon as no key was pressed for 2 seconds, after 30 seconds at the latest. It shows the time
  left, a short tip and how many threads wait for the user; agents keep working and their notifications on this computer
  wait for the end of the break. Holding its button (3, 5 or 10 seconds) ends a break early. **Pause music during breaks** (off by default) stops the music player until the layer closes. When a break is over the
  layer waits for **Start focus** or **Stop for now**. A sleep as long as the break that is due counts as that break.
  Quitting, and closing a window with unsaved files, stops the pomodoro. Settings → Pomodoro: start by hand (the
  default), when Mood Code opens, or hidden; focus 25, break 5 and long break 15 minutes after every 4 focuses; the hold;
  a sound when a break ends. The running timer is not saved.
- **Layout** (spec `desktop/0077` AC-5 and AC-6, replacing the activity bar and thread list of `desktop/ui/0009`):
  a 38px **title row** across the window, then the rail | thread splits | right panel (editor groups with the bottom
  panel under them) | full-height right sidebar. The title row holds the traffic lights, the sidebar toggle (⌥⌘B), the
  **tabs** and, on the right, Split (open a thread in a new split), Bottom panel (⌘J) and Right sidebar (⌘B). Tabs, in
  order: the pinned **Inbox** tab with its count, one closable **page tab** per open page (Automations, Skills, Memory,
  Plugins), a divider, one closable **thread tab** per open thread (ring, project tile, title; right-click for the
  thread menu, middle-click closes) and + (new thread). The selected tab has a raised fill and a 2px top rule. A
  thread tab opens when its thread is shown; clicking it shows the thread in the focused split, or focuses the split
  already showing it; the shown tab of a split view reads "+N". Closing a tab whose thread is one of several splits
  closes that split; closing the only split's tab shows the neighbouring tab. ⌘1–⌘9 go to thread tab 1–9 and ⌘W
  closes the focused split, or the thread's tab when it is the only one. Tabs and their order are remembered.
  The **rail** (260px, dragged or set with the arrow keys from 200 to 480px; double-click resets) at the left: search
  (⌘K, filters the rail's projects by name and threads by title, hidden projects included) and New thread; the sidebar items
  (Inbox with its count, Threads, Jobs with the number that need you, Automations, then More); **Pinned threads** (spec `desktop/0094`; only while something is pinned): pinned threads as
  two-line cards (project icon, title, worktree, agent, age) and pinned worktrees that open to their threads, ordered by
  dragging or with Move up and Move down, a new pin on top; a pinned item is not repeated under its project;
  the **Bots**, Pinned threads and Projects headers fold their section on a click. A folded header shows the number and the
  most urgent ring, and keeps the bots with a tab, or the projects with a thread in a tab, below it. An open Bots or Projects
  section lists its first 6 rows, the rows that need you and those in a tab, then Show more; folds are kept across launches;
  **Projects** with the project filter and Add project, each
  project with its tile and name (click to collapse; hovering shows New thread and its menu, also on right-click: New
  thread, Pin to top, Collapse, Hide project, Change image…, Detect icon again, Project settings…, Reveal in Finder, Remove…), its threads (ring,
  title, pull request number when linked, age; sub-threads under their parent; hover for Snooze and
  Settle, drag to a split, right-click for the thread menu, hover card for details) and a collapsible
  **Snoozed** group; threads without a project close the list. Threads that share a checkout sit under a foldable
  **branch row** (branch, thread count, one ring for the most urgent thread, + for a new thread there; right-click for
  Pin worktree or Pin project folder, Open in terminal, Copy branch name, Settle all threads and Remove worktree…); Settings → Sidebar → Group threads by
  worktree makes that Always or Never, and a worktree thread without a branch row names its branch on a second line.
  Open projects and folded branches are kept across launches. At the bottom, one **Settled** list holds
  the settled threads of every project, the last settled first, five cards high and then scrolling, with Restore and
  Delete on hover; a removed worktree's name is struck through; a search opens the list without changing its saved state. Above it sits the **music player** (spec
  `desktop/0098`): one row (Play, the track, Next) that opens to a card with cover, position, Shuffle, Previous, volume and the playlist. It loops the
  files of a music folder (no music comes with the app; until a folder is chosen the row is **Add your music**), never starts by itself, pauses for dictation, answers media keys and keeps playing with the window
  closed (Pause and Next in the tray). Settings → Music hides it, moves it to one of three places, picks the folder and orders the tracks by dragging. **Hidden projects** fold under it, with the waiting
  ring when one needs an answer; both together take at most half of the rail's height. Then the computers with their thread counts once an
  environment is added; the 5-hour usage meter of the last used account; footer buttons Phone remote, Usage (the Usage
  page), Activity monitor (the Activity and Ports popover, with a dot while it keeps this Mac awake), Environments, the update
  item while an update is pending, and Settings. ⌥⌘B collapses the rail to icons only (items, More, project tiles
  with a ring for the most urgent thread, footer). **Sidebar items** pinned by default are Inbox, Threads and
  Automations and Find sessions; Memory, Skills, Plugins and Pull requests sit under **More**, a popover listing "Not in the sidebar" with each item's description and Pin, a note and
  Customize sidebar…. An unpinned item shows in the rail, with a pin button, while its page is open. Right-click an
  item for Open, Open in a new tab, Move up, Move down, Unpin from sidebar ("Moves it to More") and Customize
  sidebar…; items drag to reorder, and the Customize sidebar dialog pins, orders and resets them. Order and pins are
  saved with the settings. Inbox, Jobs, Automations, Skills, Memory, Plugins, Pull requests, Usage and Settings are full pages right of
  the rail (⌥⌘1–⌥⌘9 and the Go menu also open Threads), and leaving one returns to the same thread. The splits sit right of the rail,
  each with a header (spec `desktop/0075`: project avatar, project / thread title, the branch chip, the linked pull
  request's `#n` chip that opens it, then Sub-threads with a ring and count, **Git** with the changes against the base,
  Fork, Rewind and the ⋯ menu, a close × on hover, right-click for the thread menu). There are as many splits as fit at 320px; an add that would
  push one below is refused ("Not enough room"), and splits placed earlier keep 320px and scroll sideways when the
  area narrows. Open IDE window and Open simulator sit in the right sidebar's header. The editor area fills when no
  thread is open. The layout is agent-first (spec `desktop/0077` AC-8): rail → agent splits → editor → right
  sidebar (Files, Search, Git, Scripts), with the bottom panel under the editor. **Split editors** put a second
  editor group beside the first (agent → editor | editor); **split agents** put threads side by side, each with its
  own header (project, title, branch), composer and statusline, and the focused split's header carries a 2px
  top rule. The shown thread tab names the open file, or "2 editors" while the editor is split.
- **IDE window** (spec `desktop/0039`, replaces the IDE view of `desktop/0035`): a second window, titled
  `<project> — IDE`, with only the editor, its bottom panel (that project's terminals) and the right sidebar for one
  project. It opens from the first panel toggle in the right sidebar's header, ⌃⌘E (the active project), the
  View menu or the palette; opening it again for the same project brings that window forward, another project gets
  its own. While a project's IDE window is open, a file opened from a thread (a path link or a file card's Open)
  opens in that window, which comes forward, instead of the main window's right sidebar. Closing it keeps
  unsaved files for the next time (a setting asks instead) and never closes the main window; quitting closes all. Its size and
  place are remembered. Settings and keybindings changed in either window apply in both, and Settings always open in
  the main window, which alone saves the app state; a file saved in one window reloads in the other when its buffer
  is clean. Its sidebar opens on the side set in Settings → Editor (left by default); ⌃⌘B, the View menu or the
  palette moves it to the other side in that window. ⌘W with the editor focused closes the active tab, then the
  empty editor group, and once no tab is left the window itself; a
  focused terminal keeps ⌘W for Kill terminal (spec `desktop/0065`).
- **Code editor**: open files, cursors, folds and unsaved text come back after a quit or a crash. When an agent or
  another app changes a file with unsaved edits, a bar says who and offers Compare, Merge both, Take theirs and Keep
  mine; a save never replaces a change you have not seen. A file keeps its encoding, line endings and permissions, and
  the bottom line shows and changes the cursor's line, indentation, line endings, encoding and language; other
  encodings open for reading with Reopen as…. Indentation, line endings, trailing spaces, the last line break and the
  ruler follow `.editorconfig`. Auto save (off, after a moment, on leaving the file) never formats while you type.
  Files up to 50 MB open, without colours above 2 MB; of larger ones the first part shows, for reading.
- **Finding your way in the code**: Go to file (⌘P) starts with recent files and takes `name:120`, `:120`, `@symbol` and
  `#symbol in the project`; ⇧⌘O and ⌘T open it on the last two. ⌃- and ⌃⇧- go back and forward through places in the
  code. References (⇧F12), implementations (⌘F12) and type definitions are listed in the Search tab; ⌥F12 opens a
  definition under its line, where it can be edited. The right sidebar has an **Outline** of the file in front, which
  follows the cursor, and **Problems**: what language servers and linters report, by file, with a filter and counts.
  **Check the project** runs the project's own TypeScript and `cargo check` over all of it. That runs code from the
  project, so it asks once per project first. **Fix with an agent…** puts the listed problems into a new thread. Breadcrumbs above the code open menus of folders and symbols, and the
  first lines of the class and function around stay at the top while scrolling. All but references, implementations and
  type definitions works without a language server. Go to file and symbols of a project, places and problems work with
  projects on this Mac.
- **Many files in one editor** (spec `desktop/0091`): **Open in one editor** in the Search tab, a list of references, the
  Problems tab and the Git tab opens the matching parts of all those files in one tab, under their names and with their
  own line numbers. Typing there works with cursors in several files, ⌘S saves every changed file, and ⌘Z takes back the
  last edit in all of them; a place that somebody else changed since is left alone and named. The buttons between the
  parts, or ⌥⇧↩ at the cursor, show 10 more lines; a file name, a line number or ⌥↩ opens the file there. A file that
  changed on disk says so and is not saved over. The tab shows at most 300 parts, says how many places are missing, and
  names files it cannot open. It does not come back after a restart, but unsaved text does, in tabs of the files. The
  uncommitted changes open this way for projects on this Mac.
- **Editor tabs**: one click on a file shows it in a **preview tab** (italic), which the next one takes over. Editing it, a
  double-click on the file or its tab, or ⌘R ↩ keeps it. A **pinned tab** (⌘R P) stays left, and ⌘W, Close Others, Close
  Saved and Close All leave it open. A reopened tab comes back at its place and cursor. The breadcrumbs, the lines that stay
  and preview tabs can each be turned off in Settings → Editor.
- **Files in an editor tab** (`docs/file-previews-design.md`): a file that is more than text opens as what it is.
  - HTML, Markdown, SVG, `csv` and `tsv` tables, Mermaid diagrams (`mmd`, `mermaid`), notebooks (`ipynb`), `gltf` and `obj`
    open in the **rendered view**, with a **Preview / Code** switch at the right of the tab row (⇧⌘V). The app remembers
    the last choice for each kind of file. A link to a line, a search hit and a new file open the code. The rendered
    view shows unsaved text, and a file that changes on disk is drawn again.
  - Images (also `heic`, `tiff`, `bmp`, `ico`), PDFs, video, sound, 3D models (`glb`, `stl`), SQLite databases and fonts have
    only the rendered view. A file over its limit shows its size and Open in default app: 100 MB for 3D models, 20 MB for
    the others, none for video, sound and databases.
  - Tables and databases are read only: scroll, sort, search and copy. A long file shows its first 200,000 rows. A
    database shows its tables, 200 rows at a time.
  - A 3D model can be turned, zoomed and moved, with Play animation, Wireframe, Floor grid, Reset view, its size and its
    triangle count. The view stays when the file changes. Models packed with Draco, Meshopt or KTX2 say that they have
    no preview yet.
  - An HTML page runs its scripts in a sandboxed frame without the internet until **Allow**, which counts for that file
    until the app closes. It never reads other files of the project by script. A notebook's saved HTML output runs no
    scripts, and its code never runs.
  - A file on another computer opens the same way, and a thread there has cards too, except one in a worktree of its own.
    Up to 10 MB it comes by itself. A larger one shows its size and **Load**, then the progress and Cancel. It arrives in
    pieces that wait behind live messages, and a video plays once it is here. Of a database only the rows on the screen
    are sent. The copies stay on this computer until the app starts again, 4 GB at most.
- **Git where the code is** (spec `desktop/0091`): bars beside the line numbers show what differs from the last
  commit, also in unsaved text. A click, or ⌥F5 and ⇧⌥F5, goes through the changes and shows the lines from before
  with Revert and Stage. In a diff and in the editor, ⌘R S stages or unstages and ⌘R D puts back the change under the
  cursor or only the selected lines. Everything discarded has an Undo until the window closes; when those lines
  changed since, it says so, touches nothing and offers the old text to copy. The current line ends with who last
  changed it and when; pointing at it or ⌘R C shows the commit, and ⌘R B shows blame for the whole file. ⌘R H lists
  the commits of the file, or of the selected lines, in the Git tab, and ⌘R V compares with a branch, a commit or
  another file. Marks and blame can each be turned off in Settings → Editor. Files in a Git filter such as LFS, links,
  submodules and text that is not UTF-8 say why their lines cannot be staged.
- **Conflicts** (spec `desktop/0091`): both sides are coloured, with a button that keeps each side by its branch name,
  and Keep both (⌘R 1, 2 and 3; ⌘R N goes to the next one, also in the next file). The Git tab lists the files that
  are left and counts what is open. A file that one side deleted or moved can be kept or deleted. One with a marker
  left in it is not marked as solved. While a merge, rebase, cherry-pick or revert is unfinished, a bar at the top of
  the Git tab names it and both branches, and stays until it is over. **Resolve with an agent** writes a message for a
  new thread in the same folder, which the person reads and sends. **Mark all as solved** shows once no conflict line is
  left, and **Continue** once every file is solved. **Cancel merge** (or rebase, cherry-pick, revert) is in its … menu
  and asks first, because it throws away what was solved. The Git tab also follows `git add` and commits made in a
  terminal, in a worktree once its window is in front again or a file changes.
- **Editing with less typing**: join, sort and unique lines, change case (upper, lower, title, camel, snake, kebab), swap
  characters (⌃T), shrink selection (⌃⇧⌘←), fold one level (⌘K ⌘1 to ⌘7) or all (⌘K ⌘0, ⌘K ⌘J unfolds) and go to line
  (⌃G). They work with several cursors and are one undo step each. **Emmet** turns a short form such as `ul>li*3` or
  `m10` into code with Tab or from the list of completions, in HTML, CSS and JSX, and a closing tag follows its opening tag. **Snippets**
  of your own, for all or some languages, are in Settings → Snippets: VS Code's syntax with tab stops, placeholders,
  choices and variables, and its files to import and export. A snippet is only ever text; nothing in it runs.
- **AI suggestions** (spec `desktop/0095`): after a pause in typing, an AI model writes the next piece of code in gray
  at the cursor. Tab takes it in one undo step, ⌥→ takes one word, Escape removes it, and ⌥\ asks right away. With the
  completion list open too, Tab takes the suggestion and Enter picks from the list. Settings → Editor → AI suggestions
  sets it up with your own key: OpenAI, Anthropic, OpenRouter, Mistral, Ollama, or another OpenAI-compatible or
  Anthropic-compatible address, each with its own model and effort, and a Test button. Keys stay in the macOS keychain,
  or on Windows and Linux in a file only the user can read, and are never exported. Only the code around the cursor and
  the file's name are sent, and nothing from `.env` and key files or near a secret. It can be off everywhere, off for
  one project in its Project settings, or ask only on the shortcut. An icon in the bottom line shows on, off, slow or
  failed, and why. Nothing is sent before a provider is set up.
- **Marks in the editor**: indent guides (on), colored bracket pairs (off), spaces and tabs (off, in the selection,
  everywhere) and rulers, all in Settings → Editor and off in large files. **Bookmarks** (⌥⌘K sets one, ⌥⌘L and ⌥⌘J
  go to the next and previous one in the file, Show bookmarks lists those of all files) stay on their line while you edit and come
  back after a restart, in the window they were set in.
- **Places in terminal output**: `path:line:col`, `path(line,col)` and Python's `File "path", line n` open in the
  editor with a click when the file exists. A link only ever opens a file.
- **Active project**: the folder of the last focused split's thread (its worktree, or the project folder), or the one
  picked at the top of the right sidebar. A pick there pins it ("Pinned here") until the Git button of a thread, or a
  pick of the active thread's entry, makes it follow the active thread again (spec `desktop/0075`). It drives ⌘B
  (right sidebar Files), the terminal folder, terminal tabs and the New thread dialog's default project.
- **Thread Git button** (spec `desktop/0075`): opens the right sidebar on Git set to the thread's folder (its worktree
  and branch, or the project folder); it stays pressed while the sidebar shows Git for that thread, and a second press
  closes the sidebar. The Git shortcut (⌃⇧G) does the same for the focused thread. The ⋯ menu lists, in this order:
  the folder with Copy path and Reveal in Finder, Project settings…, Fork thread, the branch (opens the branch list),
  Commit & push, Commit, Push, Pull requests (the branch's pull request with its title, `#n` and checks — N
  failed, N running or passed — when the branch has one, else `#n` when one is linked; Create pull request for a thread without a
  worktree), Changes vs base, the Worktree group for worktree threads, and Close split in a split. The branch list
  disables branches checked out in the project folder or another worktree and says where, lists remote branches
  below, and creates a branch from the current one.
- **Project icons**: adding a project scans its folder (bounded depth, entries and time) for a favicon, app icon,
  logo, `icons` folder, Tauri, iOS or Android icon and uses the best square one. Without one, the project's tile shows
  its short name (1–3 letters) on one of twelve colours, picked at random when it is added; both are editable in
  Settings → Projects, which can also detect the icon again or remove it (spec `desktop/0017`).
- **Right sidebar**: four tabs and, under them, the location row: the project, its branch and whether it follows the
  active thread (its worktree or the project folder) or is pinned. Its picker lists the project's checkouts (the
  active thread's worktree, other threads' worktrees with their ring and title, bot workers' worktrees, the project
  folder with its branch), the other projects and Add project…. Files (tree with New File, New Folder, Refresh, Collapse; right-click
  a folder or file for new file or folder, Reveal in Finder, Open in Integrated Terminal, Find in Folder, Cut, Copy and
  Paste with Finder's `name copy.ext` names, Copy Path / Relative Path, inline Rename (a rename or a
  cut and paste offers to update the imports that name the file: ask, always or never), Delete to the Trash after a confirm
  that Settings → General can switch off, and Open to the Side for files; each with a rebindable key while the tree has
  focus, spec `desktop/0027`), Search
  (find and replace: match case / whole word / regex over several lines / preserve case, groups and case changes in the
  replacement, include and exclude globs, only open files, ignored files too, unsaved text included, the last 50 entries
  per project. ⌘⇧H shows the replacement beside every match; matches, files and folders are ticked, a file shows its
  diff, and a report offers Undo all and Try the rest again. A replacement can be undone for 7 days, also after a
  restart. Files left out are counted with the reason. Send to a thread… gives the ticked places to an agent. Works in
  projects on another environment too; the tree, Search and ⌘P skip `.git`, `.DS_Store` and `Thumbs.db`, specs
  `desktop/0026`, `desktop/0091`), Git
  (branch, marked "worktree" in a worktree, the branch's pull request with its checks (opens it), Commit & push with Commit / Push / Create PR, changes against origin, commit box with a generated message,
  default-branch guard, GitHub issues dialog, Pull requests) and Scripts (named project commands, each run in its own terminal tab,
  with optional shortcuts). When the open file's language has a plugin that isn't installed, an alert here reads "Get
  the Go plugin for completions, formatting, errors and hovers": Install… opens its install picker, Not now stops asking in that
  project.
- **New thread** (spec `desktop/0081`): a dialog over whatever page is open, never a page of its own. ⌘N, the rail's
  and the tab strip's +, File → New Thread, a project's New thread in the rail, Add project, the model picker's "start
  a new thread" and Start thread from a GitHub issue (prompt typed in, not sent, on the default agent) open it;
  ⇧⌘N opens it on No project. The header reads "New thread ⌘N" and "Esc to close"; the prompt (the composer, `@`
  files, `/` commands) sits on top. Left, **Project**: Filter projects, Pinned, Others, each other computer's projects,
  No project (scratch folder) and Add a project folder…; a row shows the tile, name and "last used" or its thread
  count, and ↑↓ in the prompt or the filter move the pick. Right: **Checkout** (Main folder with a picker for
  its branch, New worktree with the branch it will make and "from <base>", which picks the base, or an Existing one; the
  default branch comes first in both pickers and **Use main** picks it when another one is set; picking another branch
  says that the folder switches for every thread in it, and uncommitted changes or a running thread in the folder block
  that and offer a new worktree from the branch instead; hidden for No project and another computer's
  projects), **Run on** (This Mac, or an environment for a project in its main folder), **Agent** and
  **Access**, then where the defaults come from. The footer has Attach, **Start and stay here** (starts it and closes
  the dialog) and **Start thread** (also the composer's send key), which opens the new thread.
- **Threads**: listed in the rail under their project, in Pinned threads or in the Settled list (see Layout), with a
  Snoozed group per project; ⌘1–⌘9 go to thread tabs. A row shows its running subagents count and its linked pull request
  (`#3`, coloured by state), and hovering it shows a card with whether it needs input or approval, the sub-thread's
  account and why it was picked, the project, branch, model, running subagents and the linked pull requests' titles. Right-click: Open in split, Copy path, Copy branch, Project
  settings, Mark as unread (or read), Pin, Write a new title, Snooze, Settle, Archive, Delete. Snooze menus list the user's snooze options (durations or day and
  time, soonest first). Archived threads leave the list and are restored or deleted from
  Settings → Archive (spec `desktop/0015`). Drag a thread to a split's left or right edge to open it in a new split
  there, or onto a split to show it there (desktop/ui/0006).
  Long-lived CLI connections, queue, rewind and fork, side questions, per-thread model and effort. Before every turn
  Mood Code saves a turn snapshot of the thread's git folder (ADR 0020, spec `desktop/0067`): the files, untracked
  ones included, in a hidden ref `refs/mood/<thread>/turn-<N>`, without touching the index, HEAD or branch; untracked
  files over 20 MB are left out and the turn says so. A prompt's **Rewind and restore files** opens a dialog whose
  **Restore files** box (checked) also resets the folder to that turn's snapshot (files created since are removed,
  git-ignored files stay); **Roll back to start** (the split header's Rewind button) and the thread's right-click menu does the same
  for the first prompt. Agents that cannot rewind their chat get **Restore files** only. Both are refused while a turn
  runs; snapshots are deleted with the thread or its worktree. A thread reads as a numbered ledger that fills its
  split edge to edge (spec `desktop/0077`): each turn has a 52 px gutter with its number ("01") and send time, the
  prompt as a `›` line, the work, the reply as plain prose and a mono footer with the turn's cost, its +/− line counts
  and **Fork** and **Rewind** (Restore files for agents that cannot rewind). The split header's ⋯ menu holds the thread's
  folder, Project settings, Fork, branch and git actions (specs `desktop/0026`, `desktop/0037`, `desktop/ui/0009`,
  `desktop/0075`). A Claude or Codex
  turn stopped by a usage limit shows when the limit resets; the thread can resume on its own a minute after, and
  can snooze until then (spec `desktop/0018`). With a fallback chain set, the thread instead moves to the next account
  with room and continues: another account of the same CLI resumes the same session from a copy of its session file,
  another CLI starts from an editable hand-off (every prompt, the last three replies, the files changed since the
  start point, the interrupted prompt) that sends itself after 30 s when nobody is watching. A line such as
  "Switched to Claude (Personal) · Opus 5.5 High" marks the move; the thread returns to its first account at the next
  prompt once that one resets when the move is lossless, else a chip offers "Claude (Work) has room again · Switch
  back" (spec `desktop/0069`).
- **Thread titles** (spec 0095): a thread starts with its first prompt's first line, and a small model's title (one line,
  at most 60 characters, in the prompt's language) replaces it once. A prompt under four words, or only a link or an
  attachment, waits for the first answer. **Write a new title** in the right-click menu asks again, from the first and
  the last two prompts. A name given meanwhile wins, a failure keeps the first line without a message, and jobs, bot
  chats, sub-threads, automation runs, imported threads and threads that run on another computer keep their titles.
- **Thread orchestration** (specs `desktop/0071`, `desktop/0086`): a thread's agent can start, message, read, stop and
  wait on its own sub-threads through Mood Code's built-in MCP server (Claude, Codex and ACP agents, not OpenCode). A sub-thread is a full thread
  listed under its parent in the sidebar, with the account it runs on and why it was picked; it runs on the parent's provider, on the account
  with the most room in its 5-hour window, at that account's default model, and on another provider only when the
  user's latest prompt names it or Settings → Orchestration allows other providers. It never gets more access than its
  parent. `own` (the default) works in a new worktree started from a snapshot of the parent's folder, uncommitted work
  included, with "Merge into parent" in its menu; `shared` works in the parent's folder, read-only unless the parent
  has Full access. When a sub-thread finishes a turn, its final reply is posted into the parent and wakes the parent's
  agent if it is idle (a thread menu switch turns the wake off); a result the parent has not read goes out with its next
  prompt, also after a failed or stopped turn. At most 6 run at once per parent (more wait) and they nest 4 levels deep.
  The phone pill and the desktop row count running sub-threads with subagents.
  - **Phases and reports**: a sub-thread can wait for others to complete first, and is marked blocked when one does not.
    It reports completed, failed or blocked, and can ask its parent a question that the user may answer too; the first
    answer counts.
  - **Dock**: above the composer, a parent's sub-threads by state, with Open, Stop and Keep open. Those that need the
    user come first and are answered in place.
  - **Hand-offs**: an agent can give work to another thread of the project or a new one, after the user agrees on a card.
  - **Closing**: two minutes after its result reached the parent, a sub-thread settles and its agent process ends. The
    row and the thread show the time left and Keep open, and flag changes not merged into the parent.
  - **Approvals**: off by default, a parent's agent may answer a sub-thread's permission requests once each, up to its own
    access level. Protected files, elevated commands, anything but a plain command or file change, and work someone else asked a bot for stay with the user.
  - Deleting or archiving a parent asks whether its running and waiting sub-threads stop or become threads of their own.
  - Settings → Orchestration shows which agents get the tools, checks the tool server, holds the options and has five
    prompts to start from.
- **Find sessions** (spec `desktop/0078`): the rail item (history icon) opens a large dialog, "Find sessions",
  that searches the sessions other agent CLIs kept on this Mac, never Mood Code's own threads: Claude Code
  (`~/.claude/projects` and every Claude config folder), Codex (`~/.codex/sessions` and `archived_sessions`, per
  `CODEX_HOME`), OpenCode (its `opencode.db`), Cursor (`~/.cursor/chats/*/*/store.db`) and Gemini CLI
  (`~/.gemini/tmp/*/chats`). Antigravity is listed as not readable yet; a CLI whose folder is missing is hidden. One
  field searches the prompts and replies (every word must start a word in the session), with agent chips and their
  counts. Results are newest first: agent, first prompt with the match marked (or a snippet when only a reply
  matched), folder, turns, date, the project and a checkbox (↑↓ move, ↵ checks, ⌘↵ imports). The preview shows the
  agent, date, turns, model, title, folder, branch, "can resume · session id kept" or "read only" and the transcript
  in the ledger style. Each session's project defaults to the project whose folder holds its folder ("matched by
  folder"); the row's tile and the footer's Project change it, to No project, or to Add project… with the session's
  folder. **Import n as threads** makes an **imported thread** per session titled from its first prompt, with the
  transcript as history (rewind and fork do not reach it) and a note saying where it came from. With **Resume in the
  same CLI session** (on by default; Claude Code, Codex and OpenCode, when the folder and the account the session was
  written in are still there) the next prompt continues that session in its folder; otherwise a hand-off with the
  prompts and last replies waits and goes with the next prompt to a new session. Importing a session again opens its
  thread. The index (`cli-history.db` in the app data folder, SQLite full text) is refreshed 20 seconds after launch,
  when the dialog opens and, while it is open, whenever the CLIs' folders change.
- **Bots** (specs `_root/0076`, phases 1 to 3, and `_root/0088`): a bot is a named agent with a soul, its own memory, its own chat and
  workers. The rail's **Bots** group (between the sidebar items and Projects, also as tiles in the collapsed rail)
  has a search, an order (recent activity, name or by hand) and + with New bot…, Browse templates… and From a link or
  file…. Each bot has a row with its face and state, name, age, what it is doing or last said (bold when unread), a
  lightbulb with new suggestions and its Needs you count; a paused bot is dimmed, a muted one has a crossed-out bell.
  The face folds the row open to its chats and running workers, and the fold is kept. A right-click has Message, New
  chat, Rename, Pause, Mark as read, Mute, Settings, Export and Delete. **New bot** opens
  **Bot templates**: 24 templates in six categories with a search and a category filter, and for each one a sample of
  its chat, what it does first, its skills, its triggers (they start off) and its connectors. **Needs setup** marks a
  template whose connector is missing: GitHub needs a signed-in `gh`, Slack and Linear a connection under Services or an
  MCP server of the chosen agent, Google an MCP server. With only the connection people can start the bot there, and
  the template says that reading older messages or issues takes an MCP server. A template, **Blank bot** or **From a link or file** leads to the form: face, name (its handle,
  `@moss`, comes from it, in Latin letters for a Cyrillic name, and can be edited there), who it is, what it watches, does and reports (these write `SOUL.md`), a switch per skill and
  trigger, the agent and model, its projects, Your access (default Auto), Others' access (default Supervised; the most
  anyone else's request runs with) and Look around. Nothing is saved before **Create bot**. A bot from a template
  opens on its chat and starts with the template's first step, which asks for repositories or channels and which
  triggers to turn on. The home folder starts as `~/.mood-code/bots/<handle>`, its scratch space and the chat's
  working folder. A **face** is one of 16 drawn characters in eight colours, or a picture; a bot without one gets it
  from its name. A **bot file** (`<handle>.moodbot.json`, one bot as text) comes from a file or a public https link,
  and a review shows every text in it in full, with hidden characters marked, before the form. Such a bot gets no
  projects and the default access, its triggers start off, and its chat waits for the first message.
  Each bot opens as its own page tab with a sidebar: status ("Working · This Mac"), **Home** (with its Needs you
  count), **Chat**, **Triggers** (count), **Access** (how many other people can ask), **Soul, memory and skills**, **Settings**, its **Workers**, the home folder, "Works while this Mac is awake" and
  **Pause**, and its **Chats**. **Settings** has the face, name, agent and model, projects, **Commits its work** (on; off leaves a worker's changes uncommitted in its worktree), both access levels, Look around (what to look
  for, how often, between which hours, weekdays only), notifications (everything, only when it needs you, nothing),
  home folder, **Export bot…** (a bot file with the soul and the skills and triggers you pick, each shown in full
  with repository names, paths and likely keys marked; triggers you have not approved are left out; memory only when you turn it on, after seeing it) and Delete: the chat is deleted, the soul, memory and skills go to the Trash, the
  workers stay as threads in their projects, the home folder stays. **Home** shows the header (purpose from
  `SOUL.md`'s first line, agent, access, projects, **Message <name>**), **Waiting for your answer** (approval cards
  with the exact command and Approve / Deny, question cards with Answer, from the chats and every worker, and triggers
  someone else asked for; approvals and questions are in the Inbox and on the phone too), **Suggestions**, the
  **Board** and, on wide windows, a column with the channels, the next triggers and the ones the bot came with that are
  still off, each with **Turn on…**, which opens it filled in to check and save.
  The **Board** holds longer work under Needs you, Working, Waiting, Planned and Done. The bot adds and updates items
  with the `bot_item_*` tools, and you can add, edit, reorder, comment, delete with Undo, hand one to the bot or close it. A worker's
  item follows its state, and an item nobody touched for five days is marked stale. An item keeps who asked for it:
  handing over one that someone else asked for opens a chat of its own with their access, and its text goes in as
  untrusted. **Suggestions** come from **Look
  around**, a read-only turn in a hidden thread of its own (every 4 hours, weekdays 8 to 20 by default): at most 5 a look and 20 open,
  each with Start (a new chat with the request ready to send) and Dismiss, which also keeps it from coming back. A
  look is skipped when nothing changed or over 85% of the usage window is used, and stops at 85%; Home shows when it
  last looked, what came of it and what it cost, and **Look now**. It is on for new bots and off for bots made before
  it existed. Only bots on Claude Code, or on Ollama through it, can look around: a look runs without your own Claude
  Code settings, plugins and MCP servers, and the other agents have no way to leave their allow rules out. One bot looks
  at a time, and a look that hits the usage limit ends there.
  **Chat** is the bot's own thread in the ledger layout, hidden from the rail and tabs; a link to it opens
  the bot page. This home chat takes what you ask and what scheduled triggers bring. You can open any number of other
  chats, rename and settle them, and a GitHub issue or pull request gets one of its own that later requests about it
  go on in. Rust puts `SOUL.md` and `MEMORY.md` in front of the chat's first prompt and in front of any later
  prompt once either file changed, and does the same for workers. For a code change the bot calls `thread_create`
  with `project` (one of its projects): the worker is a sub-thread of the chat in that project, in a new worktree from
  its checked-out branch (`shared` uses the project folder), at the bot's access for you, and keeps its source (Chat)
  and requester. **Soul, memory and skills** lists `SOUL.md`, `MEMORY.md`, `memory/*.md` and the bot's
  own skills (`skills/<name>/SKILL.md`: new, copied from Agent Hub, removed to the Trash) from
  `<vault>/bots/<handle>/` with a Markdown editor (Saved / Edited, ⌘S, Reload, Show in Finder, Save; an edit
  you have not saved is kept, also over a restart, and marked in the list and the sidebar; a narrow window shows the
  list or one file; a file the bot changed since it was opened is not overwritten unless asked), and
  every save keeps the replaced text in `.backups/` (the last 10 per file). When the folder is gone, every page of the
  bot says so, and this one says where it was and offers to find it, make a new empty one or delete the bot. **Triggers** lists each trigger (clock
  icon, name, when, last run and next run, an on/off switch) with **New trigger**; a trigger opens in an editor
  beside the list: name, **When** (Schedule, GitHub, Slack or Linear; Webhook waits for a relay), for a schedule the repeat (the same choices as in Automations, with the next times and the time
  zone), **Do** (the instructions), **Work in** (the bot's chat, a new worktree of one of its
  projects, or a project's main folder), **Open a draft pull request** (off; needs a new worktree and a bot that commits
  its work: after a run that changed files Mood Code itself puts them into one commit on a new branch `bot/<bot>/<name>`
  in the GitHub repository that is shown beside the switch before you save it, and opens a draft with the title and text the bot wrote;
  the switch says that GitHub can run the changed code as soon as the draft is open, that a bot can put local work you have
  not pushed into its changes, and how far the agent is kept from pushing itself; in a public repository nothing names the
  request, its link or the people; the agent's own commits stay in the worktree; the work stays there too, and the thread and the
  answer say why, when the run started from commits that are not on GitHub, changed a file GitHub or another build service acts on by itself, such
  as a workflow, a file that looks like a password or key, or one with something from your ignored files in it, or more than 1,000 files, 10 MB in one or 50 MB in all;
  the pull request starts no bot and no automation), **Access** (the lower of it and the bot's, also for runs in its chat),
  what to do **if the last run is still going** (skip, wait, or side by side in worktrees), **tries again** after a
  failure, **Test** (runs the saved trigger once now with the newest matching event or marked samples), Save, Discard, Delete
  and its last runs (a click opens the chat or the worker). Waiting events queue, up to 20, and survive a restart; turning
  the trigger off closes them. A run
  that waits longer than 10 minutes for your approval shows under Needs you and holds up nothing.
  Schedule triggers run on the Automations engine and are listed under **Bot triggers** on the Automations page
  (a click opens the bot's Triggers). When one is due, its instructions go into the bot's chat as a message whose
  first line names the trigger and the due time, or start a worker (source TR, requester the trigger's name) that
  reports back to the chat. Like automations, times missed while the Mac slept or Mood Code was closed fire once,
  marked late. **Pause** stops every trigger
  (running workers keep going); on resume, times that passed while paused do not fire, and GitHub events of the last 24
  hours do. In the chat the bot can list, make, change and delete its triggers, GitHub ones too, when you ask ("every
  weekday at 9, triage new issues") with the `bot_trigger_*` tools, which only a bot's chat gets. A trigger someone
  else asked for keeps their access and stays off until you approve it; they cannot change or delete one. A **GitHub** trigger picks an **Event** (CI failed, Pull
  request opened, merged or closed, Review requested of you, Issue opened, Issue labeled, Release published,
  @<handle> mentioned and more), its **Repositories** (`owner/name`) and conditions, the same as in Automations; its
  instructions get `{run.url}`, `{run.log}` (the `gh run view --log-failed` command), `{commit.sha}`, `{pr.url}`,
  `{issue.url}`, `{author}` and the like filled in, and titles and text from GitHub follow, wrapped as untrusted
  outside content. A **Slack** trigger picks channels the app was invited to and starts when somebody begins a message
  there, also in a thread, with `@Mood Code moss …`; the message gets an 👀 reaction at once, and the answer says how to
  write back; an edited message starts nothing and shows in Activity; the bot's name can be left out when it is the only one that listens in the channel, and
  otherwise the reply lists the bots. A channel the app has left shows on the trigger and on the Slack row, and the trigger says when nobody of the service is on Who can ask. A **Linear** trigger picks teams and starts when a label is added or `@moss` is
  written in a comment. Both start only for people on Who can ask, for a label the person who added it; when Linear does
  not say who that was, nothing starts and Activity says so. A run gets the lowest of the person's level, the trigger's
  and the bot's level for others. The answer goes into the message's thread or a comment on the issue, once, also when
  the run failed. An issue does not start the same trigger again while its run is open. After a break Mood Code reads
  back up to 24 hours, and at most five runs start a minute from what it missed. **Access** shows **Channels** (Chat, always on; **GitHub** with an on/off switch, the repositories
  it listens on, the `gh` account, its state: listening and when it last checked, slowed down by GitHub until a time,
  signed out, or an error; Check now; and the How to ask line, "write `@moss` in an issue, a pull request or a
  comment", and **Requests at the same time**, 2 unless you change it; **Slack** and **Linear** with where the bot listens, the state of the connection and how to
  ask; Webhooks shown as not yet), **Who can ask** (the warning that anyone listed can make the
  bot run commands with your access and that Mood Code checks the list before the agent sees a request; a table of
  Who, Where, Most access (up to the bot's Others' access) and Can ask for (shown to the bot), with you in Mood Code first at your
  access, your GitHub account at Supervised, and **Anyone else: ignored, not answered** last; Add person by GitHub username, or picked from the people in Slack or Linear), **Always allowed** (what you
  let this bot do without asking, from **Always allow for this bot** on an approval of your own request in its chat;
  never for others' requests or triggers, and cleared when its agent, home folder, projects or your access change) and
  **Activity** (requests,
  dropped requests, trigger runs and replies, with links). Rust polls each repository through `gh api` every 60 s
  while Mood Code runs and the bot is not paused, from a saved cursor per repository (catching up at most 24 hours
  after sleep), using ETags so unchanged lists cost no rate limit, and waits out GitHub's rate limits. A mention of
  `@<handle>` (outside code and quotes) from someone not on Who can ask is dropped in Rust and logged; anyone listed,
  or you, gets a turn in the chat of that issue or pull request, headed by its source (GH, "@ana-k on rs/cors#201", on Who can ask ·
  Supervised; the turn shows the person's words, with What the agent got one click away), and the turn, plus any
  worker it starts, runs at that person's Most access, never above Others' access. A comment from your own GitHub
  account runs at Supervised, because an agent using `gh` writes as you too; your own pushes, pull requests and
  releases only set off your trigger, so they run with its access. Such a turn, and every worker it starts, reads only
  the folder it works in, and a worker only starts in a project of the repository the request came from. Codex enforces
  that with a permission profile; Claude Code asks you before it reads or runs anything else, so Auto and Full access
  still ask there. The other agents can read any file on the Mac, so they do not answer other people, and say so on
  GitHub, until you turn on **Let other people ask anyway** on the Access page. More requests than the bot may answer at
  the same time, or more than 20 in an hour, wait, and Mood Code replies that they are in the queue. Access is checked
  again when a turn starts, so removing someone also stops what they had waiting. When the turn ends, Mood Code
  posts the bot's last reply as a comment through `gh` as you, ending "Asked by @ana-k via Moss" and "— Moss (bot)".
  Events from people not on the list run at most at Others' access. Everything a turn for someone else starts, a
  worker, a message to one or a trigger, keeps their access, and no other agent may approve its requests. Someone else's turn sees
  only the board items they asked for and the workers started for them, no triggers, and none of the bot's or your notes,
  and the memory curator does not read those chats. A worker's report for someone else never goes into your own turn:
  if results do not start turns in that chat, it says that the report waits, with **Continue for <name>**. The home
  chat's header filters turns: All, You, Triggers. Home's **Reach it from** lists Chat and GitHub with their state and links to Access.
- **Inbox** (specs `desktop/0051`, `desktop/0077` AC-12): the home page; `/` always leads to it, and Threads with no thread
  open shows an empty state with New thread. The app opens on it at launch (the saved
  splits wait behind it, so Threads and the thread tabs return to them); the Inbox tab or rail item (its count is
  Needs you plus unread), ⌥⌘2 or Go → Inbox open it too. The header reads "5 threads · 3 projects · 2 computers";
  once an environment is added a scope switch shows Everywhere, This Mac or one computer. Sections, across every
  project: **Needs you** (approvals, the agent's questions, failed turns not yet opened, with Mark all read on its
  line), **Working**, **Done, unread** and **Up next** (the next three automation runs, each opening its automation).
  A job that needs you shows once, as its thread's row with the job's reason; a job without a thread is listed above.
  A row shows the status ring, project tile, project, agent (or "sub-thread") and branch, age, the title, then the
  pending item: "APPROVAL Run `npm test`" with Allow once, Allow for this thread (agents that support it), Deny and
  Open thread; "QUESTION …" with one button per choice when it is a single one-choice question of up to four
  choices, and Answer in thread; the running call and its timer ("Running `npm test` 0:42 · turn 2", or "from
  <parent>" for a sub-thread); or the reply's last line with "Worked 4m 22s +38 −6". Hovering a row shows Mark as
  read / unread, Snooze and Settle; right-click opens the thread menu. Clicking a row selects it and shows its
  detail on the right (the first thread that needs you is selected by default): the agent's kicker ("Claude asks"),
  turn and age, title, project, branch and agent, the last reply, then for a question every question with its
  choices and "Or answer in your words" and Send answer (drafts are shared with the thread's own panel), for an
  approval the command or diff with "Or tell it why not", Allow once, Allow for this thread and Deny (Deny with
  reason once a reason is typed), and otherwise the work summary and Mark as read; Open thread ↵ is always there.
  Double-click or Enter opens the selected thread, ↑/↓ move the selection. A finished turn the user has not opened
  is unread until opened; Mark as unread or Mark as read (row right-click, the palette, the Thread menu) sets it by
  hand.
- **Agent replies**: file paths the agent writes as inline code or links, and the files named on tool cards, are links
  when the file exists (`src/greet.ts:42` too): a click opens the file at that line and selects it in the Files tree.
  Code blocks have Copy; `bash`, `sh`, `zsh`, `shell` and `console` blocks also have Run, which runs the command in a
  new terminal tab in the thread's folder (spec `desktop/0014`). Replies read like chat, not a document (spec
  `desktop/0079`): 15px Plex Sans, headings sized for chat, bold lead-ins ("Done:", "Blocked:") opening tight lists,
  tables with hairlines and mono numbers, code on the raised surface, quotes as a left rule, links in the signal
  colour.
- **Preview cards** (spec `desktop/0079`, `docs/file-previews-design.md`): every file with a file view that a turn writes
  or edits, or its reply links or names in inline code, shows at the end of the turn (at most six, inside the thread's
  folder only, once the write has finished).
  - An HTML page shows as the page itself, at its real size and the width of the reply: hover, click, type and select
    text work, and the wheel scrolls the thread. Above it one line says "Page by the agent" with the title, the path,
    Fold, Export and Open ↗. Up to 70 % of the thread's height it shows whole; a taller one is cut there with Show all.
    A page that always grows with its window scrolls inside once it is opened. A page without colours of its own takes
    the thread's; one written for white paper keeps white paper. A page that draws nothing shows only the line and why.
  - Fold is remembered per page; Settings → Threads → HTML pages makes the one line the default.
  - A page runs its scripts in a sandboxed frame with no access to the app or the network. It gets the keyboard only
    after a click or Tab into it, and Escape gives it back to the thread. An https link in it is asked about first.
    Files beside the page load, CDN assets only after Open. Pages load near the visible part and unload far from it.
  - Every other kind of file with a file view (see Files in an editor tab) gets a card: a window strip with the file
    name, a 260px still (the picture, the PDF's first page, the model, the video's first frame, the first rows, the
    rendered text), the title (first heading or file name), the kind and path, and Export (save a copy) and Open ↗, which
    opens the file in an editor tab. A click on a video, sound or 3D model starts it inside the card, and a click on a
    picture opens the image viewer. Cards read their file only when they come near the visible part.
- **Pull requests** (spec `desktop/0031`, page in `desktop/0077`): a page tab (⌥⌘7), opened from the rail (under
  More), Go → Pull requests, the palette, the Git tab, the thread ⋯ menu and a thread's `#n` badge or pull request
  card (those open that pull request). The list shows whether `gh` is signed in and the GitHub pull requests of every
  project (views Mine, Review requested, All open, Closed; search with `label:`, `author:`, `is:draft`; sort; a
  Filters popover for state and projects with a count; "updated … · every minute" with refresh; rows with project,
  state, labels, branch, author, age, checks, review and comments; "n of m" and Load more). Opening one turns the
  list into a 320 px column beside it (its title goes back to the whole list): a header with state, project, number,
  updated time, refresh, Open on GitHub, **Merge…** and ⋯, the title, "wants to merge n commits into base ← head", a
  copyable `gh pr checkout n`, +/− in n files, and the tabs Summary (description, checks with Re-run failed; editable
  reviewers and labels and the threads on this branch beside them), Timeline (commits, comments, reviews, a comment
  box with Request changes, Approve and Comment) and Code (changed files in the diff view, Open in editor). Actions:
  Merge (a dialog: squash, merge commit or rebase, each described, and delete the branch), Close / Reopen, Ready for
  review / Convert to draft, Update branch, Check out, Copy link, Open on GitHub. With GitHub off the page says so and
  links to Settings → Source control. A pull request link of the thread project's repository in an agent reply or a
  command's output links it to the thread: a `#n` badge on the row (also on the phone) and a card under the message;
  nothing opens by itself. Data comes from `gh`; the page refreshes every 60 s, linked states every 5 minutes and
  on focus.
- **Review notes** (spec `desktop/0050`): in a diff (a Git tab diff tab or a pull request's Code tab) hovering a line
  shows a `+` in the gutter; a click, or a drag over several lines, opens a note editor under the lines (⌘↵ saves),
  and saved notes stay inline with edit and delete. Notes collect per project (per pull request on its page) in a
  pending review, kept across files and restarts, shown as a bar "n notes · Send to agent · Discard" above the diff
  and in the Git tab. Send to agent sends one prompt (per note: `path:lines`, the quoted lines, the note) to the
  thread that edited those files (a pull request's linked thread), else the thread on screen, or to one picked from
  the menu; a working agent gets it queued. In a pull request, Post to GitHub posts the notes as a review with line
  comments; notes on lines GitHub's diff does not show go in the review's text. A note whose quoted lines changed
  follows them when they only moved, otherwise it is marked outdated and kept. Notes on removed lines need the side by
  side layout.
- **Thread chat navigation**: with two or more prompts, a slim rail of marks on the chat's left edge, one per
  prompt; hovering shows the prompt with the turn's last reply and the two prompts before and after it, with how many
  more there are above and below; clicking any of them scrolls to it and flashes it, and the marks of the turns in view
  are lit with the current one emphasised. ⌥⌘↑ and ⌥⌘↓ scroll to the prompt before or after the one at the top of the
  chat. A magnifier above the marks, or ⌥⌘F (**Go to my messages**), lists all your messages with a filter; messages an
  automation, a bot or another thread sent carry their sender's mark, and **Only mine** leaves them out. ⌘F in a thread,
  its composer or a sub-thread (**Find in thread**) searches everything in it: messages, replies, thoughts, tool calls
  with their output and edits, questions and file names, each match with its place. ↑ and ↓ move, Enter goes there, ⌘Enter
  or a click goes there and closes, Escape clears the text and then closes. Going to a match opens what is folded, shows
  a call the tool calls setting hides, and marks the words. In the editor ⌘F stays the editor's find, and Edit → Find
  follows the focus. Subagents started together fold into one card
  ("3 subagents", "2 working · 1 done", elapsed time, a status dot per avatar). A lone running subagent opens by
  itself; a card of two or more stays closed until clicked, so long batches don't push the chat away. Each entry shows
  its live activity and opens its sub-thread (spec `desktop/ui/0008`).
- **Tool calls in the chat** (specs `desktop/ui/0010`, `desktop/0077`): the tool calls between two agent messages fold
  into one mono summary ("Read 1 file · changed 3 files · running 1 command", in German too); a lone call shows as its
  own row. A running run shows its rows as they come and folds once it ends. Each row is one mono line: a kind tag
  (READ, LIST, EDIT, WRITE, DELETE, MOVE, CMD, SEARCH, WEB, TODO, TASK, MCP, TOOL, THINK), the target, +/− counts and a
  check, `failed`, or a running timer. Rows open by kind: an edit shows an inline diff with its +/− line counts, a command its output and exit status, a read or
  search clickable paths, an MCP call pretty JSON. MCP servers show their name and, for about 70 well-known ones,
  their Simple Icons logo, else a plug. The agent's thinking (Claude, Codex, OpenCode, ACP agents) shows as dimmed
  THINK rows. A finished turn folds everything before its final reply under "Worked 1m 36s · read 6 files · ran 4
  commands", but a large in-between message such as a table stays open; the running turn and a turn that failed or
  asked a question stay open. Simulator tool calls keep their card. The phone app shows the same runs, rows, thoughts
  and fold, with a plug icon for every MCP server.
- **Questions and approvals**: when the agent asks multiple-choice questions (Claude's `AskUserQuestion`, Codex's
  `request_user_input`) or asks before a tool runs, a panel takes the composer's place: one question at a time with
  numbered options (click or press the number), an own-answer box, a `1/n` dropdown to jump back and change an answer,
  and Submit (⌘↩) once every question has one; approvals offer Allow once, Allow for this thread or Deny, and typed
  text denies with that reason. The thread row shows Needs input; the transcript keeps a card of the answers, or says
  the questions went unanswered when the turn stopped (spec `desktop/0029`).
- **Dictation**: the mic button or its shortcut records in Rust, one recording at a time across windows, for at most 10
  minutes. The text comes in while you talk: every pause of 0.6 s sends a piece to the speech model, and it lands where the
  dictation started, also when you type or move the cursor elsewhere. The model hears a stretch of up to 29 s again with
  each new piece and corrects its text, unless you edited it. Esc or the cross beside the button cancels and takes
  out only what the dictation wrote. A second press before the microphone is open ends it too. Sending while you
  dictate closes the microphone, waits for the last words and then sends the message with them; Esc during that wait
  keeps the text unsent, and nothing is sent when the engine fails. Leaving the thread ends it and the last words go
  into that thread's draft; closing the new thread dialog shows what was said in a notice with Copy. Closing the main
  window closes the microphone.
- **Dictate anywhere** (Settings → Voice, off by default): while Mood Code runs, also with its window closed, one key works
  in every app. Hold it for more than 250 ms to talk and let go to paste; two taps within 400 ms talk hands-free until one more
  tap; any other key or a mouse button pressed while holding cancels and does what it always does. The key is Right Option on macOS and Right Ctrl
  on Windows and Linux, or another single Ctrl, Alt or Command key. The **voice pill** shows at the bottom centre of the
  screen with the focused window, above full-screen apps and without taking the focus: X, sound bars and stop while it
  listens, then a spinner, then a check mark, "Copied. Press ⌘V", "Nothing heard" or the reason of an error. Escape does the
  same as X (not on Wayland), until the paste keys go out. The text is pasted into the app the dictation started in, marked so that clipboard managers
  leave it alone and with its line breaks as spaces, and the old clipboard comes back with all its formats 5 s after the app
  has read the text, or before Mood Code quits. The text stays on the clipboard instead when another app is in front, no
  input or a password field has the focus, the system does not say which, the old clipboard could not be put back, or the app
  did not read the text within 2 s. A clipboard that a password manager marked is never replaced or saved, nor is something
  copied during the delivery: then the pill says so and keeps the text until **Copy text** or X. In a Mood Code message box it goes
  in at the cursor. A lock, sleep, a changed user or a pill that does not show turn the microphone off. macOS needs the
  Accessibility permission. On Wayland the key comes from the desktop's global shortcut portal, and the text is only copied.
- **Composer**: a `›` prompt line with attach, dictation and send (stop while a turn runs) at its end, the queued
  prompts listed above it ("QUEUED 2", edit, reorder, Send now, remove), and "Working · 0:43 · ⌘. to stop" at the end
  of the ledger while a turn runs. Under it a 26 px mono statusline (spec `desktop/0077`): the agent and model menu,
  the project, the branch switcher, the access level as four notches with its name (Supervised, Auto-accept edits,
  Auto, Full access), the prompt cache timer, the environment, and on the right the turn number and the thread's
  cost. Attach files and folders (folders outside the project only after a confirm); `/skill` chips. Markdown live
  preview (`docs/composer-markdown-shortcuts-design.md`): ` ``` ` then ⇧↩ opens a framed code block with a "Plain
  text" language picker on its top edge (picking one writes ` ```ts ` and colours the code; typing it works too); in a
  block ⇧↩ is a new line, ⇧↩ on a second empty last line or ↓ on the last line leaves it. `1. `, `- ` and `* ` start
  lists (bullets drawn as a dot); ⇧↩ adds the next item, on an empty item it leaves the list. Inline `code`, **bold**
  and _italic_ style only where CommonMark parses them. Fence lines and inline markers hide unless the cursor is on
  them. ↩ only sends (or breaks the line with ⌘↩ to send), and the text is sent exactly as typed. Each image gets a
  chip in the text where it was added, kept in step with the thumbnails (removing either removes both, undo brings it
  back) and sent as `[Image #N]` in text order. A sent prompt shows in the thread in a read-only composer view with
  the same formatting and its chips, long ones collapsed; clicking any
  image opens a full-window viewer with ←/→ (spec `desktop/0028`). In a Claude thread, a timer in the statusline
  counts down the 5 minutes the prompt cache stays warm after a turn ends, muted at 0:00 and hidden while a turn runs;
  Settings → Chat → Prompt cache, with a sentence on why the cache matters, turns it off (specs `desktop/0054`,
  `desktop/0059`).
- **Suggested prompts** (spec 0095): Tab in the empty composer of an idle thread, whose last turn ended well, opens a menu
  like the / and @ menus with up to five texts to send next. The agent's guess comes first (Claude writes it after a
  turn, Codex only when Tab is pressed, with a row that says it is thinking), then texts from the last reply found by
  rules: blocks of plain text, phrases the reply asks for ("reply “go ahead”") and the options of its last question. Code,
  commands, data and output are left out. Tab or ↩ puts one into the composer and never sends it, Escape closes the menu,
  and with nothing to offer Tab moves the focus. Nothing on the screen tells of them before Tab. Jobs, bot chats,
  automations, sub-threads and threads on another computer have none; the phone app shows them as chips. Settings → Threads → Suggest prompts with
  Tab (on) turns it off, and then nothing is asked for.
- **Providers**: Claude Code, Codex, OpenCode (`opencode serve`), Gemini CLI (ACP) and Muse Code (`muse acp`) as
  provider instances with their own binary, config folder, launch arguments, environment (secrets in the keychain) and
  model list (favourites, order, hidden, custom). Operations a CLI can't do are hidden. Cursor, Qwen Code, MiniMax
  Code, Grok, Kiro, Kimi, Cline and Pi (through `pi-acp`) run through the same ACP adapter; they start turned off and
  show their install command until found. DeepSeek Harness shows as Coming soon. **Add custom agent** in Add provider
  takes a name, an icon (picked or uploaded, kept as a 64 px PNG), the launch command that starts ACP mode and
  environment variables; a custom agent has no usage meter and can be deleted like any instance (spec
  `desktop/0059`). **Ollama** runs Claude Code against an Ollama server (default `http://localhost:11434`, set per
  instance as its server address) on the models it has pulled, with all of Claude Code's tools; it starts turned off,
  needs both `claude` and a running server, and walks through each missing step (install Ollama, start `ollama serve`
  with a 64k context, pull a model) with the command to run. Its models come from the server's `/api/tags` and take
  favourites, order, hidden and custom like any other; it has no usage meter. Usage meters for Claude and
  Codex; on macOS the Claude sign-in is read through `/usr/bin/security`, which its keychain item trusts, and kept
  for the app's run (spec `desktop/0026`). At start and about once a day Mood Code reads each CLI's latest version
  (npm, GitHub releases, or Homebrew's API for a Homebrew install; Cursor, Muse, Kiro, MiniMax and custom agents have
  no feed) and shows "Update available: 0.41 → 0.45" on the provider, with a dot on the rail's Settings button.
  Update shows the exact command for how the CLI was installed (Homebrew, npm, pnpm, Bun, uv or `claude update`),
  lists that CLI's running threads to wait for or update over, runs it in a terminal tab and reads the version again;
  Skip this version hides the badge until a newer one ships (spec `desktop/0080`).
- **Activity monitor and Open ports** (spec `desktop/0060`, popover in `desktop/0077`): the rail footer's Activity
  monitor button opens a 600 px popover beside it with two tabs, Activity and Ports (with the port count), refreshed
  every 2 seconds only while it is open, and the "Keep this Mac awake while agents work" switch at its foot. Activity shows a memory bar of this
  computer's total split into Mood Code, Agents and Terminals, then rows by project for each thread's agent CLI,
  each shared agent server (Codex, OpenCode) and each terminal tab, with CPU and memory summed over the whole process
  tree, sorted by memory and Mood Code last; each row's menu has Open and Stop (asks first; a thread's turn stops as
  Stop does). Ports lists every TCP port listening on this computer, From Mood Code (with project and thread or tab)
  before Other apps, with Open in browser, Copy URL and, only for Mood Code's own agents and terminals, Stop. Rust
  checks every Stop against a fresh process table and refuses any process not under one of Mood Code's own agents,
  servers or terminals. Work on other environments shows as "Running on <environment>" rows without numbers.
- **Usage page**: the rail footer's Usage button or usage meter, Go → Usage (⌥⌘8), Settings → Usage and the command
  palette open the Usage page tab, with a provider menu, the range (past 24 hours, 7, 30 or 90 days) and Show (Cost,
  Tokens, Limits). Cost and Tokens show the total with its sessions, per day and the busiest day, a note when some
  tokens have no price, a line per provider, a daily (hourly for 24 hours) chart with a hover readout, totals with
  cache savings, cost or tokens by type, and a breakdown by model or day. Limits shows each account's 5-hour and
  weekly meters with a tick for how much of the window has passed and the reset time, as Used or Left, "Not signed
  in" with Open Settings, and a link to the fallback chain. It counts every session on this Mac from the CLIs' own logs (Claude Code,
  Codex, OpenCode, Gemini CLI, each account's folder included); cost is an estimate at API prices from a bundled table
  built from LiteLLM's, and a model with no price shows "—" (spec `desktop/0030`). Counts read `950`, `1.2K`, `3.4M`,
  `10.9B`, `1.2T` and cost `$4,394.92` in every language (spec `desktop/0037`).
- **Memory**: a Markdown vault at `~/.mood-code/vault` (global, `me/`, per project). The first prompt carries the note
  labels; agents read notes through a built-in MCP server; a strict curator (Claude Haiku by default) saves at most
  three changes after a thread idles or settles, each with Undo. Settings → Memory turns it off, moves the vault and
  picks the curator; its Open Memory page row and a project's memory link lead to the Memory page (spec
  `desktop/0058`). Its left sidebar shows the vault as a tree with friendly names (About me, Notes, each project with
  its avatar; a removed project's folder by its slug, dimmed), each note's title over its label, no `index.md`
  files, and search over title, label and text. **Recent changes** on top lists what agents saved, updated or
  removed (kept in `<vault>/.changes.json` across restarts), when, and the thread it came from, with Undo while the
  note is unchanged; a dot marks notes agents changed since the last visit. The open note shows title, label,
  Properties from its front matter and the body rendered like chat Markdown, with `[[links]]` that open notes; Edit
  shows title and label fields over a CodeMirror source editor (Done, Esc or the Save key saves). New note, Move to,
  Reveal in Finder and Delete (to the Trash, with Undo) keep every index line in sync, and the secret check refuses
  key-like text and addresses with a login (`postgres://name:password@…`). A note created or edited there carries `by: user` in its front matter ("Written by you"): the
  curator never updates, merges or prunes it and its prompt says which notes are the user's. The header switches
  between Notes and **Graph** (spec `desktop/0089`): every note is a dot in its folder's colour, sized by its lines;
  links are solid lines, related notes (a rare shared tag, one naming the other's title, or shared uncommon words) are
  fainter and dashed, at most four per note. A project's soul is a larger dot with the project's picture and its
  name, its notes hang on it, and a bot's soul links to the souls of the projects it works in. Pan, zoom at the pointer, drag a dot, hover to light its neighbours, click
  to open the note beside the graph, right-click for its menu, or use Tab, the arrows and Enter. Its settings filter by
  words, `#tag` and folder, show tags, missing notes and index files, and set sizes and forces. Dots keep their places
  between visits and a new note grows in without moving the rest. Under an open note: a note graph (1 to 3 steps),
  Linked from with the line around each link, and Related with its reason and a Link button. Typing `[[` completes note
  titles, and renaming or moving a note updates the links to it, with Undo. Agents pass `related` when they save a
  note, get likely related notes back, and add links with `memory_link`.
- **Project soul** (spec `_root/0093`): one file per local project in the memory vault, `<project>/SOUL.md`, that
  says what the project is: What it is, Who it is for, Built with, Main parts, Rules that hold, Where it stands, Uses and
  is used by, and **From you**, which no agent changes. The curator's model drafts it once after the project's first
  finished thread, or with **Write it** on the Memory page and the project's settings page. An agent updates the parts
  with `project_soul_update` in the turn that changed the core of the project; the curator does it when the agent forgot,
  at most once per thread. Each change shows in the thread and in Recent changes with Undo. Two updates merge by part, and
  a part that changed since the agent read it is refused with its new text. Agents' parts hold at most 60 lines and 4,000
  characters. Memory off, a project's memory off and remote projects: no soul is written.
- **From one project to the others** (spec `_root/0093`): the Memory block lists up to 12 other local projects, one line
  each, those linked to this one first, then the last used; `memory_read` opens a whole soul. `project_ask` starts a
  sub-thread that answers one question about another project. Its agent can only read, in that project's folder and notes;
  it starts nothing and asks nobody else. It uses the sub-thread limits, shows under the asking thread with the project's
  picture, and its answer comes back like any sub-thread's. Refused for archived and remote projects, a folder that is
  gone, automations, and work for people other than the owner; a bot asks only its own projects. Settings → Projects →
  Memory: **Other projects can read it** (on). Off: other projects do not see it listed, find its notes or ask it, and
  refusals sound as if it did not exist. Its own threads then save to its own notes only, never to About me or Notes, and
  the curator does the same. A bot that works in such a project saves nothing in a shared one either. A project whose
  folder or Git history also holds such a project cannot be asked; its settings row says which one, also when the app no
  longer lists it. The choice belongs to the folder, so it stays when the project is removed and added again. Closing, archiving
  or removing a project stops the threads that answer about it and leaves out answers not yet delivered. One prompt the
  owner typed may lead to 10 questions over all its sub-threads, and one question may take 10 minutes; a line in the thread says
  when a limit was hit. What another project's notes say reaches an agent marked as data. OpenCode shares one tool server
  between threads, so while a project is private no OpenCode thread saves anything, which its settings row says when
  OpenCode is on. A bot on OpenCode and a thread whose memory is off get no memory tools.
- **Plugins** (spec `desktop/0057`): the Plugins page lists one language plugin per language and the icon themes as
  cards (logo, what it includes, size, Install or Installed ✓ with ⋯ Details / Remove…, Update with its size), with
  All / Installed (n) / Not installed tabs, search, the Languages / Icon themes / Custom chips and a "Suggested for
  your projects" row from the file types in added projects. All 26 languages install: TypeScript/JavaScript, Python,
  Go, Rust, Java, Kotlin, C/C++, C#, Swift, Ruby, PHP, Shell, Dart, Lua, Elixir, Zig, Scala, Haskell, SQL, HTML/CSS,
  JSON, YAML, TOML, Markdown, Terraform and Dockerfile. Each bundles a formatter, a language server and, where the
  language has one, a linter. Dart, Elixir, Zig and Terraform use the formatter (and for Dart the analysis server)
  from the user's own SDK, shown as "Found, version x" or with its install command; Metals and haskell-language-server
  install through Coursier and GHCup (spec `desktop/0073`). HTML/CSS, JSON
  and YAML use the bundled Prettier and `vscode-langservers-extracted` or `yaml-language-server` (spec
  `desktop/0066`); JSON and YAML ship about twenty JSON Schemas (package.json, tsconfig, ESLint, Prettier, GitHub
  workflows and actions, Dependabot, Compose, GitLab CI, pnpm-workspace…) mapped by file name, so config files get
  key and value hovers, completions and errors without fetching anything. Install opens a picker with a checkbox per tool, its size or
  the toolchain it uses, and the total download. Downloads (official releases, pinned, checksummed; npm servers by
  their pinned package tree, with no npm scripts) go into `<data dir>/plugins/<plugin>/`. Toolchain tools (gopls,
  rustfmt, CSharpier, RuboCop…) run their exact, pinned install commands in a visible terminal tab after a confirm,
  then every tool is checked again; a missing language (Go, .NET, Java…) shows its install command and download
  page. A tool already on the Mac shows "Found, version x" and is used as is. The detail dialog lists each tool's
  state, version and path, Add or Remove per tool, the formatter switch, the TypeScript plugin's "Use the project's
  own formatter" switch and the projects where its nudge was declined, with Reset. Remove deletes Mood Code's
  copies only, lists the user's own tools that stay with their uninstall command, and waits for a running download.
  A toolchain tool older than its pinned version gets Update, which runs its new command after the same confirm. The
  detail of an installed language plugin shows its running language servers by project with their memory.
  Catppuccin Icons, Symbols, vscode-icons and Seti are icon themes: Use, or Settings → Appearance → Icon theme, switches
  the file tree, tabs, quick open and file chips; Material stays built in and fills any icon a theme lacks. TypeScript
  starts installed; formatters downloaded before plugins are moved into their plugin, which becomes installed.
- **Your plugins** (spec `desktop/0085`, ADR 0025): **Add plugin** takes a plugin from a folder or a Git link
  (`owner/repo`, a GitHub or https link, `#tag` or `#commit`; without one the newest version tag). A dialog shows what
  it adds, what it may do, the hosts it reaches and every command line in full, after a count of the commands that can
  run any code; nothing runs before **Add and allow**. A download from Git can be cancelled.
  - A plugin can add tools (its own page as a right sidebar tab), themes, icon themes, formatters, language servers,
    palette commands with shortcuts, status items (two at most), prompts for the composer's / menu, and templates for
    bots and automations. A bot template is a bot file and passes the same checks and the same full review; an
    automation template names no project, access or command. Both show the plugin's name in the galleries and start
    nothing by themselves. Everything it
    adds goes away when it is turned off; a chosen theme then falls back to the default. Status items that do not fit
    in the statusline move into a menu at its end.
  - A tool's page has no network and no access of its own. It asks Mood Code through `window.mood`: project files, Git,
    thread titles, the message box, notifications, `mood.fetch` to its listed hosts and its listed programs, each only
    with the permission in its manifest. Links are asked about every time, and files that agents, editors, Git hooks and
    CI run on their own cannot be written. A tool that stopped the app is not loaded at the next start.
  - Git plugins are copied and update from their card. A folder plugin reloads when a file is saved. New permissions,
    hosts or command lines hold a plugin back until **Review changes**. An update of a plugin with any access is
    reviewed first and says how many files changed.
  - A tool's tab is hidden by a right-click on it and comes back from the menu beside the tabs.
  - **Create a plugin** writes a working plugin from one of seven templates, holds the whole reference, and turns a
    sentence into a prompt for an agent, to copy or to start a thread with. **Check plugin** lists every problem.
    `examples/plugins/` holds the templates and the JSON schema of the manifest.
- **Agent Hub** (spec `desktop/0074`, replaces the Skills page of `desktop/0056`): one page for everything the agent
  CLIs on this Mac read, with its own sidebar: Overview, Skills, Instructions, Hooks, and Configs & MCPs (each with a
  count), the detected agents as two-letter tags (Claude Code, Codex, Antigravity, Cursor, OpenCode, GitHub Copilot,
  Hermes Agent, OpenClaw, Gemini CLI, Qwen Code, Kiro; an agent shows only when its home folder exists; clicking one
  filters every section) and the shared folder `~/.agents` with Open. The rail item's badge is the number of agents
  out of sync. Locations come from a Rust registry per agent; a location no CLI documents is left out.
  **Overview (Agent Sync)** checks that every agent uses the shared folder: shared skills linked into each agent that
  keeps its own skills folder (Codex, OpenCode, Gemini CLI and Copilot read `~/.agents/skills` themselves), no copies
  where a link belongs, `~/.agents/main.md` present and referenced by each agent's instruction file, hooks calling
  scripts in `~/.agents/hooks`, and the servers of `~/.agents/mcp.json` present in each agent's MCP config. It shows
  "n of m agents are out of sync" with a ring, what is shared (skills, instructions, hook scripts as "n of m agents"),
  and one row per problem with the affected agents and a fix. Every fix and **Review and fix all…** open a review of
  each file operation (create, link, replace a copy with a link, edit with a diff); nothing is written until
  **Approve**, and an edit whose file changed since the review is refused. Hooks that do not call the shared scripts
  are shown but not fixed automatically.
  **Skills** keeps 0056's scanner and copies detection: a list with search, All / Copies / Manual filters and "manual
  only" and "copy" labels, **Install from link** (unchanged, with its review) and **New skill** (creates
  `~/.agents/skills/<name>/SKILL.md` from a template and links it into the agents that need links). The editor's meta
  row shows the agents that read the skill, its source, its files (each opens in the editor) and an Automatic /
  Manual only menu that writes `disable-model-invocation`; Delete… is in the overflow menu with Undo.
  **Instructions** groups Shared (`README.md`, `main.md`, missing ones with Create), Claude profiles, agent home files
  and the added projects' `AGENTS.md`, `CLAUDE.md` and `GEMINI.md` (a file that only says `@AGENTS.md` shows the
  pointer), filtered All / Global / Projects. **Hooks** lists each agent's hooks files with counts; the editor has a
  Form view (event and its meaning, editable command, timeout, Test, which runs the command once with a sample payload
  in a temp folder and shows the exit code and output, and an on/off switch that removes the hook from the file and
  keeps it in Mood Code so turning it on puts it back) and a JSON view; Add hook offers only that agent's events.
  **Configs & MCPs** lists config files per agent with their MCP counts and `~/.agents/mcp.json` as the source, and a
  table of MCP servers across agents (type, command or URL, agents, state: ok, sign in from Claude's needs-auth
  cache, or error); selecting one shows each agent's entry with env and header values masked until Show. **Add
  server** and **Share with all agents** write each agent's own format (JSON, OpenCode's JSONC without comments,
  Codex's TOML with its comments kept) after the review; Hermes' YAML and OpenClaw's JSON5 are listed but not
  written. One editor serves every section: file name and path, Saved or Edited with ⌘S, Copy path, Show in Finder,
  Open in an editor tab, Reload, Save; line numbers and syntax colours. Saves write the real file behind a link,
  atomically and keeping its mode; JSON, JSONC, TOML and YAML that do not parse are not saved and the error shows with
  its line; the previous text is first copied to `<app data>/agent-hub/backups/<file>-<hash>/<time>` (last 20 per
  file) and the toast offers Undo. A file that changes on disk while open reloads when clean and shows **Reload** /
  **Keep mine** when edited; leaving an edited file asks Save, Discard or Cancel. Writes are refused outside the
  registry's files, the skill folders and the added projects' known files. Remote environments are not shown.
- **Automations** (specs `desktop/0055` and `desktop/0087`): own scheduler with a menu bar icon (closing the window keeps
  them running; the icon shows the Needs you count and lists those threads, each opening its thread, plus Open Inbox).
  - **Page**: the automation cards in the left sidebar (search, sort, group by folder, New automation, Import from
    Claude, import and export as a file, Pause all) and one rounded card on the right: the open automation with
    **Detail** (what it does, next runs, the last 30 days, instructions, Suggest improvements after each run, the
    proposal to Apply or Discard) and **History**. A run opens in the **run card** beside it (in its place, with a way back, when the window is narrow), a full thread view with
    the composer that is not a split, under a record of what started it, its tries, time, cost, changed files, branch
    and pull request. Automation runs never join the thread list, splits or project filters; Inbox lists one only while
    it needs the user (an approval, a question, a failure not yet opened). **History** for all automations is its own
    page with filters by automation, result and days.
  - **Editor page** (File → New Automation…): name, instructions with variables inserted by a click, up to 10
    **triggers**, any folder or a new scratch folder each run, Run on (This Mac or a connected environment, mirrored
    and synced back as in spec `_root/0048`; offline when due skips the run "Environment offline"), a new worktree per
    run or the project's own folder, agent, model and access. **Test run** tries the unsaved version. The **template
    gallery** has 18 templates in five groups with search and a preview.
  - **Triggers**: On a schedule (every 5 minutes or more, hourly, daily, weekdays, weekly, monthly, a cron pattern),
    Once, GitHub (ten events with conditions, read with `gh` every minute), Web call (a loopback address with a token
    that shows once) and After another automation. Text from GitHub or a web call is given to the agent as untrusted.
  - **Options**: a check command that must succeed before the run starts, up to 3 more tries after 1, 5 and 15 minutes,
    a time limit on working time, what happens when the last run is still going (skip, wait, side by side) or the Mac
    was asleep (run once, run if not too late, skip), a new thread each run or the same one, what to do when it asks
    (wait or refuse), and when to tell the user (every run, only problems, never).
  - **Always allow**: a run's request can be allowed for good. The rule belongs to that automation, matches that exact
    kind of request, and can be removed in the editor. It is offered only for requests the app fully understands: one
    exact command, plain uses of a short list of `git` and `gh` commands, or files in the run's folder. Changing the
    folder, the agent or the access removes the rules, and the editor and the card say so.
  - **From a chat**: Claude, Codex and ACP agents can list, create, change, run and delete automations with the
    `automation_*` tools, and `/automate` starts from a sentence. Every change waits for the user's yes on a card that
    shows what will happen, always with the access level and the check command, at any access level.
  - **Limits**: 100 automations, 60 runs started per hour together (later ones wait), 30 web calls per hour each.
    Claude desktop scheduled tasks and imported files arrive paused.
- **Jobs** (spec `_root/0090`): a board of coding work that agents do, with one thread and one worktree per job.
  - **Page** (⌥⌘9): the columns **Pending**, **Waiting** (Needs you, the waves, Planned, Paused), **Implementing** and
    **Done** (To review, Finished), or the same as a list; search, a project filter and the counts. A card moves by
    mouse, from its menu, or with the keyboard (Space picks it up, the arrows move it, Space drops it, Escape puts it
    back).
  - **Making jobs**: the line at the top of Pending, the editor (description, done when, project, agent, files), a
    pasted list (asks before it makes several), **Make a job** on a thread or a GitHub issue, and `/job` in a composer.
    Make a job on a thread puts that thread itself on the board.
  - **Moves**: to Waiting asks when it should start: as soon as there is room (the default), in the next wave, after
    certain jobs, or at a time; to Implementing starts it or
    goes on; back to Waiting pauses it and keeps its work. Stopping a running job always asks, and throwing its work
    away names the files that would be lost. A move never commits, merges, pushes or answers a question. Moves that
    stopped nothing have Undo. Closing the question without an answer leaves the job where it was. A job starts from the
    remote's version of its branch when that is ahead, else from the local one. Where a rule merges it always starts from
    the local one.
  - **Start jobs…**: a sheet that queues several cards at once, side by side or in waves of a chosen size, now or at a
    time. It says how many run at once and names what would hold them up. What it offers to change on the way (collect on
    a landing branch, let jobs start, Auto) happens only with Start. Cards are picked with ⌘-click, Shift-click or
    X, or all of Pending is taken.
  - **Waves** count per project. A new job joins the wave that is open; the next one starts when every job of the earlier one is finished by the user. A job
    that failed or was stopped holds back the ones that need it, with **Go on without it**.
  - **Factory switch**: Running or Paused, how many jobs at once (3 by default, 2 per project), how many checks at once
    (2 by default) and why nothing starts.
    A planned time missed by more than 12 hours needs the user. After a restart an interrupted job goes on by itself
    once, then needs the user.
  - **Hand-in**: the agent hands in with the `job_hand_in` tool, saying for each done-when point whether it is met and
    how it knows. A turn that ends without a hand-in is asked for one once. The job then goes through the stages of its
    recipe, waits under To review, and only the user finishes it.
  - **Recipes**: Auto (follows the kind of the job; the default), Quick (build), Standard (build, check, review, fix),
    Factory (plan first, may split the work over sub-threads, then the same) and the user's own: stages on or off, a plan
    that waits for a yes, extra instructions and the reviewer's account. A recipe the user picked wins over the kind. The
    card shows the stages and where the job stands.
  - **Kinds** (spec 0095, with Auto): Research (build; ends in a report), Small change (build, check) and Code (build,
    check, review, fix). The title and description give a first guess, Research or Code, without a model call; the card,
    the editor and the line at the top of Pending show it, and one click flips it before the start. The agent may name
    another kind, but the changed files decide at the hand-in: none is Research, at most 50 lines in 3 files without a
    risk is a Small change, everything else is Code. A change a reviewer objected to stays Code, also after **Check
    again**. Without Git the files cannot say, so work by an agent that can write is always Code.
  - **Research jobs** start in the project folder with an agent that can only read, so they take no worktree and what the
    user edits there is never theirs. An agent that cannot be kept from writing (all but Claude Code, Codex and Ollama)
    gets a worktree. It may search and read the web when the job and its text are the user's own; then key and credential
    files (such as `*.pem`, `.npmrc` and `secrets.*`) are closed to it as `.env` is. It hands in a report,
    Markdown up to 200,000 characters, kept as a file in the app's data folder and shown on the job with **Save to
    project…**, **Copy** and **Add as jobs** for its follow-ups. An agent that ends without one is asked once, its last message
    counts when it has the content, and otherwise the job needs the user. No check and no review. Deleting the job asks
    first and deletes the report. When a file has to change, the job moves to a worktree (without Git it goes on in the
    folder): the same thread, a fresh session with the job and what was found, as Code. A job the user set to Research stays read only until they ask for changes.
  - **Check**: Mood Code runs the project's check command in a clean copy of the job's commit, so nothing that is only in
    the agent's folder helps it pass. Dependency folders and the files in `.worktreeinclude` come from the user's own
    checkout. It suggests commands from `package.json`, `Cargo.toml`, a Makefile and the like, and the user confirms one
    per project. The text is kept in the app's state and never read from the repo. It has a time limit, a clean
    environment and its whole process group is stopped with it. The card says when a job changed scripts, settings or
    tests the check depends on; without a review such a job needs the user. With no command it says Not checked.
  - **Review**: a new thread reads the job, the diff and the done-when list. It is on the account and model that built the
    job, or on the one picked in the recipe or in Settings → Threads → **Jobs are reviewed by**; no other account is ever
    tried (`docs/adr/0030`). It has no way to write, so only Claude Code, Codex and Ollama can review. When it cannot
    run, the job needs the user, and the card says why and offers Take it unreviewed. It never sees the builder's chat.
    When the files keep changing, three reviews in a row are the most; then the job needs the user. With Auto, a
    **Review** switch in the editor and the quick line leaves it out; it remembers the last choice per project. No rule
    merges a job that was not reviewed, small changes included.
  - **Fix**: a failed check and serious findings go back to the agent, at most two times each, then the job needs the
    user, who can check again, ask for changes or take it as it is. Results count only for the commit they were made
    from; work left without a commit is committed at hand-in or goes back. A job without a change and without a reason
    for it does not pass.
  - **Tools for agents**: `job_update`, `job_hand_in`, `job_list` and `job_create`. A created job lands in Pending with
    its maker's name, at most 10 a turn. No tool starts, merges or deletes a job. Claude Code has the tools a job needs
    to hand in, report, review and plan from the start and does not have to search for them.
  - **Jobs other people ask for**: a job added or changed in a bot's turn for someone else shows who asked and keeps their
    access through every fix and review. Its check waits for the user's yes for each state of the files. Starting it by
    hand offers to run it for them or as the user's own job.
  - **Break down…**: an agent that can only read turns a goal or a list into jobs with waves, done-when points and the
    files each will touch. They are a draft to edit; nothing is on the board before the user adds it.
  - **Overlaps**: a card names the other queued or running jobs that will change, or have changed, the same files.
  - **Landing**, per project, on a bar above the board: ask before merging (default), collect finished jobs on a landing
    branch (`<prefix>landing/<date>`) that the user merges as one, or merge by itself what is low risk. A rule lands only
    a commit that passed the check and the review, never a job someone else asked for or one that changed what its check
    depends on. A job whose text someone else wrote (an issue by another person, or one a bot or an automation added)
    also waits, and the card says whose text it is. "Start as my own" ends that; an edit does not. Low risk is decided by fixed rules (size, deletions, dependencies, CI, sign-in, secrets, agent rules and
    more), and the card names the one that held a job back. Landing branches and merges stay on this Mac.
  - **Merging**: the dialog says how far the branch is behind and whether it conflicts. Mood Code merges the target into
    the job's branch, checks that result again and then moves the target. It leaves a checkout with changes alone and
    says what is in the way. Commits the remote had first are not the job's: the dialog says that the target gets them
    first, that is a step of its own, and Undo leaves them there. A rule never moves the user's branch to them, and when
    the target has commits of its own beside them the job waits until the user has merged. Merge all ready goes one by one and stops at the first problem. A merge cut off by a quit is
    put right at the next start and named on the card, which offers Merge again; Do not merge always holds. A cut-off undo is treated the same way, with Undo again. Undo works until something is
    pushed or newer work stands on it. A conflict goes to the agent with one click, by a rule once by itself.
  - **In Done**: the job's change file by file with notes on its lines, commits, sub-threads, previews and follow-ups that
    become jobs. Merge, Finish, Ask for changes, Throw away, and a Git menu to commit, push and open the pull request,
    which names the issue the job came from; the card's menu has the same. A branch goes only when the user ticks it. Git in the shell of a job's agent
    is set up to refuse a push from the job's own repository until the job is finished; a repository its tests make may
    push to a folder on this Mac. That is a guard against habit and no lock: `gh` and OpenCode
    are not covered.
  - **Limits**: time (3 hours by default), tokens and cost per job. Time is the time its agent worked: waiting for an
    answer or an approval counts nowhere, unless another of its threads works meanwhile. At one of them the agent stops, its work is kept and
    the job needs the user. The factory starts nothing new on an account that has used 85 % of its usage window
    (adjustable) and goes on after the reset.
  - **While you were away**: after an hour without a hand on the jobs page it opens with what is ready, what needs the
    user, what it cost, why jobs stopped, what was merged and what to do next. When two or more jobs ran and none is left
    to run, a notification says the same.
  - **Keep awake**: a switch in the header, the same setting as in the activity monitor. It also holds the Mac awake for
    jobs planned within 12 hours, and the header says when the Mac runs on battery. Wherever a later start is picked while
    it is off, a line says so with a button to turn it on. Nothing turns it on by itself. In the same places a line says when the
    agent may stop to ask before a command, and offers Auto for that job. The answer is kept for the next jobs of that
    project until the app quits, and a planned card says when its agent may stop to ask.
  - **How the jobs went**: finished per week, the share that passed first time, working time and cost, by recipe and agent.
  - **From issues** (spec `_root/0095`, part E): **Add from…** at the top of Pending opens one picker with a GitHub and a
    Linear tab, search in the service itself, filters, pages of 50 and several picked at once. They land in Pending in
    the order shown, and nothing starts. What is picked is listed by number or key and stays picked over a change of tab,
    project or team; each issue goes to the project of its own repository or team. Title, text, link and author come over; text by somebody else is marked as
    theirs. An issue whose job is not finished yet is marked and cannot be added twice, also after it moved to another Linear team. The first import from a Linear
    team asks which project it belongs to; the picker remembers it and can change it. The Issues dialog of the Git tab
    adds GitHub issues too. Mood Code changes nothing in GitHub or Linear. The automation template **Fill the board from
    new issues** has an agent write jobs.
  - Without Git a job works in the project folder, one at a time. **Show every thread** also lists threads that are not
    jobs.
- **Terminal**: PTY tabs per project, numbered Terminal 1, 2, 3 within the project and renumbered as tabs close;
  rename by double-click or the tab's right-click menu (an empty name brings the number back); a tab opened to run
  one command (a project script) is named after it (spec `desktop/ui/0007`). Warp-style ghost suggestions from a per-project
  SQLite history (5,000 commands per project) through zsh and bash shell integration. Settings → Terminal adds copy
  on select, right-click paste (⌃-click keeps the menu), jumping to the bottom on typing, OSC 52 clipboard writes from
  programs (never reads), Option as Alt (left, right or both, macOS), scroll speed and a faster one while ⌥ is held,
  5k to 50k lines of scrollback, GPU rendering through WebGL (Auto falls back to the DOM renderer) and bold text in
  bright colours, all applied to open terminals at once (spec `desktop/0059`).
- **Editor**: CodeMirror 6 tabs, atomic save, ⌘P, find and replace in the file (⌘F, ⌥⌘F, ⌘G; the same engine as Search, "3 of 41", only in the selection, marks at the scrollbar), diff tabs (layout, whitespace, wrap, line numbers, context
  lines and red and green or blue and orange colours set in Settings → Diffs). Two editor groups side by side (Split Left / Right
  copies a tab; both copies edit one document), tabs dragged to reorder, to the other group or to an edge to split, and
  a tab menu: close others / saved / all, copy path and relative path, reveal in Finder (spec `desktop/ui/0004`). Format on
  save: a project's own Prettier, Biome or Oxfmt (the nearest folder with a formatter's config decides; when that formatter
  is not installed the file stays as it is, never restyled by another one), else the user's custom formatters, else the language plugin's formatter
  (Prettier, Ruff, rustfmt, gofmt, google-java-format, clang-format, CSharpier, swift-format, ktlint, shfmt, RuboCop,
  PHP CS Fixer, dart format, StyLua, mix format, zig fmt, scalafmt, Ormolu, sql-formatter, Taplo, terraform fmt), used whenever it is found; a missing one's toast offers Install…. Format Document
  always says why a file was not formatted. A file outside every project is formatted on save only by a custom formatter. A thread's
  worktree counts as a project everywhere in the editor; without `node_modules` it uses the formatter installed in the project's own
  folder, and its TypeScript server waits until the packages are installed. Each installed language plugin's
  language server runs per project (TypeScript uses the project's own TypeScript, else a pinned, checksummed copy;
  spec `desktop/0034`), with its linter as a server (ESLint, Ruff, clangd's clang-tidy, ShellCheck) or run on save
  (golangci-lint, ktlint, SwiftLint, PHPStan, Credo, TFLint, hadolint), each diagnostic labelled with its source: a hover card with
  the signature, docs and errors, red and yellow underlines with gutter dots and scrollbar marks, ⌘-hover underlining the whole target (a
  module string, a path, a URL, a name) and ⌘-click (a URL opens in the browser), F12 and a
  right-click Go to Definition (a picker for several results; `node_modules` and `.d.ts` files open read-only), F8 /
  ⇧F8 between problems, and Settings → Editor → Language features with each running server's status and Restart
  server. Completions come from the same server (spec `desktop/0065`): the list opens on the server's trigger
  characters (`.` after `["1","2"]` lists the array methods), from the first letter of a name, and on ⌃Space; each row
  has a kind icon, the label with the typed letters in bold and the type dimmed on the right, and a side panel shows
  the selected item's signature and docs. It is alphabetical before a letter is typed, then fuzzy-ranked with the
  server's order and items accepted recently in the project nudged up. Enter or Tab inserts the server's edit,
  snippets with tab stops and auto-imports. Typing `(` or `,` shows the call's signature with the current parameter
  in bold until `)` or Escape. A file with no server completes from words in the open files and its language's
  keywords. F2 renames a symbol through the project, files open or not: the Search tab shows every place before
  anything is written, unsaved text is changed in its editor and stays unsaved, and Undo takes the whole rename back;
  a rename inside one file is made at once. ⌘. or the light bulb beside the line numbers lists the fixes of the problem
  at the cursor, with one entry for all problems like it, and the server's rewrites. **Organize imports** (⌥⇧O)
  sorts them and removes unused ones; as a setting, every save sorts them; **Fix all problems in this file** is in the command palette. A fix may
  run a command of its language server, never a program. Other uses of the symbol at the cursor are marked. Types and
  parameter names can show between the code (⌃⌥I, off at first), and names are colored by what they are where the server
  tells.
- **Look**: nineteen dark and light themes for the whole app, editor and terminal: Mood (the default, graphite and
  paper), Mood Darker and Mood Light, five GitHub themes, VS Code's Dark Modern, Light Modern and Monokai, and T3
  Code's Ocean, Grove, Iris and Ember (each Dark and Light). Create theme edits every colour from any starting theme
  with a live preview; Add theme imports a VS Code theme from Open VSX, a file, pasted JSON or a link; user themes can
  be edited, duplicated and deleted (spec `desktop/0016`). The editor selection stays visible in every theme, focused or
  not. Interface font and code font pickers list the installed fonts; interface font size; ⌘+ / ⌘- / ⌘0 zoom.
- **Shortcuts**: one registry of commands with Cursor's keys where Cursor has the action, else T3 Code's, else our
  own (spec `desktop/ui/0003`); keys act by focus (terminal, then editor, then app), are rebindable in Settings → Keybindings,
  and every icon-only button shows its name and current keys in a tooltip. ⌃⌘E opens the IDE window. A shortcut can be two steps, VS Code style
  (⌘R then W, spec `desktop/ui/0005`): a corner hint waits for the second key, Escape cancels, and the menu bar shows such
  keys in the item title. In the editor ⌘K starts such keys, as in VS Code; everywhere else it is Search threads.
- **Settings** (specs `desktop/0059`, `desktop/0077`): a closable page tab (⌘, opens it and focuses Search settings)
  with its own column: Search settings, then five groups, Agents (Threads, Providers, Usage, Memory, Permissions),
  Workspace (Projects, Worktrees, Source control, Archive), Editing (Editor, Snippets, Diffs, Terminal, Simulators), App
  (General, Appearance, Chat, Notifications, Keybindings, Voice) and Connections (Services, Devices, Environments), and About on
  its own. Each section has a title, a one-line description and hairline rows under small uppercase group headings;
  short choices are segmented controls, the access level is four cards with notch glyphs, Projects lists the projects
  beside the picked one's settings, Notifications is a table of events with their rings, Appearance a grid of theme
  previews (Dark, Light, Custom with Add theme and Create theme) and Keybindings a table filtered by category or by
  changed shortcuts;
  Permissions lists only the running OS's permissions (macOS: microphone, camera, screen recording, accessibility,
  Full Disk Access, automation, local network; Windows: microphone, camera, firewall, Developer Mode; Linux:
  microphone, screen capture, the Android emulator's `kvm` access, firewall), each with what needs it, Granted, Not
  granted, Not asked yet or Check manually where the OS can't be read, Request where the OS can prompt (on macOS it
  first clears a screen recording or accessibility grant left by a build with another signature), Open settings,
  and a Refresh that also runs when the window regains focus; Voice dictates on this computer with one selected
  speech model from five, each downloaded (pinned and checksummed; a dropped, cancelled or quit download
  continues where it stopped, and the disk is checked first) or removed on its row, with the same progress and Cancel in
  the composer when dictation has no model yet. While none is there and none was picked, the setup, dictate anywhere and
  the microphone button get the best one that hears the app's language and the dictation language: Parakeet v2, then v3,
  then Whisper Base. The five are Whisper Base (existing
  users keep it), Small and Large v3 Turbo on whisper.cpp, and Parakeet TDT v2 (English) and v3 (25 European
  languages) on ONNX Runtime (not on Intel Macs, which have no ONNX Runtime build), a row saying when it can't hear the dictation language; plus the dictation
  language (English by default, never the system's), Remove filler words (on; English and German "um" and "ähm", and a
  short word stuttered in those two languages, "the the"; a word that is often doubled on purpose stays), a Dictionary of names and terms with optional "sounds like" words (project names are in
  without an entry, unless they are made of ordinary words like "landing-page"; Whisper reads the terms first, and every model's text is corrected by spelling and, in English, by
  sound, except a capitalised name inside a sentence), a microphone picker with a
  Test level meter of up to 15 seconds (a missing device falls back to the system default with a notice; unplugging it keeps what was said), Stop after silence (Never to 2
  minutes, 1 minute by default), and Advanced: Use GPU for Whisper and Keep model loaded (5, 15, 60 minutes or
  Always);
  confirmations, hold ⌘Q to quit, keep this Mac awake while agents are working (off by default; `caffeinate -i` while
  any local thread or automation run is in a turn, released when all are idle or on quit, also a switch in the
  rail footer's Activity monitor menu, which shows a dot while it holds, spec `desktop/0054`); Threads holds new thread defaults (agent,
  model, effort, access, project), Write thread titles (on) with the account and model that write them (the thread's own
  account and its small model; only Claude and Codex can), who reviews jobs (the builder's own model, or an account and
  model), Suggest prompts with Tab (on), snooze options, the fallback chain (an ordered list of accounts a thread moves
  along at a usage limit, each at its default or a picked model; a new thread whose account is out of usage starts on
  the first one with room), usage limit resume and auto-settle (days, keep unread threads, keep threads with an open
  pull request, on by default) and Settle threads whose pull request was merged (off; only a merge seen happening
  counts, and the thread on screen waits); Orchestration holds the
  sub-thread options; Usage shows each account's limits as remaining or used; a Projects
  page per project (short name, colour, icon, pin, archive, defaults, scripts, terminal history, memory, remove).
  Searching "formatters" offers a link to the Plugins page, where formatters now live.
- **Thread rows** (spec `desktop/0092`): Settings → Sidebar, the sidebar's menu and a thread's right-click menu open one
  dialog with a live preview. Title, time, pin, pull request, sub-agents, branch, project, agent, computer, changed
  lines and a space go on up to three lines or into a tray, by dragging, by keyboard or from each item's menu. Presets
  (One line, Two lines, Card), Undo, and a second tab for the lines of the hover card. The same section holds row
  spacing, thread times, project order (as added, by hand, recently used, name), thread order (last activity, created,
  needs you first), grouping by worktree and the pages. The defaults look as the sidebar did before.
- **Changed settings** (spec `desktop/0092`): a dot marks a setting that differs from its default and resets it, with
  Undo. **Changed** at the top of the settings list shows only those, and Reset all… lists them first. General →
  Export settings… and Import settings… write and read a JSON file without accounts, paths, devices, custom themes, the
  dictation dictionary, dictate anywhere and its key, the commit message style and the branch prefix; the import shows what will change and skips values it does not know.
- **More choices** (spec `desktop/0092`): Appearance has Contrast (System follows macOS Increase contrast), Motion, a
  terminal font and wrapping of long code lines in chat. Chat has what Enter does while the agent works (⌥Enter does
  the other) and where a thread opens. Diffs has which files start closed. Terminal has the cursor's shape, its blink
  and the line height. Source control has the merge method the dialog starts on.
- **Agent credits** (spec `desktop/0092`): Settings → Source control → Agent credits can leave out lines such as
  `Co-Authored-By: Claude` from commits and pull requests made in the app and from the message GitHub writes for a
  squash or merge commit, and tells Claude Code to add none from its next start. Lines that credit a person stay, amended commits are not changed, and other CLIs have no such setting.
- **Notifications** (spec `desktop/0049`): Settings → Notifications switches system notifications per event (thread
  finished, needs input, failed, usage limit reached or resumed, terminal bell of a terminal out of sight; the bell is
  off by default), only while Mood Code is in the background (default) and optionally not for the thread on screen.
  One of seven generated sounds with a volume plays with each notification; Send test fires a real one and, when
  macOS blocks Mood Code, says so with a button to System Settings. Clicking a notification brings the window back
  and opens its thread or terminal. The Dock icon counts threads waiting for approval or an answer (switchable), and
  the in-app toast still covers the focused window. Settings from the old single mode carry over.
- **Services** (spec `_root/0095`, part E): Settings → Services shows GitHub, Linear and Slack: who is signed in, the last
  contact, what uses the connection and Test. GitHub signs in through `gh`, and its row links to Source control. Linear
  takes a personal API key, which is tested before it is kept in the macOS keychain, or on Windows and Linux in a file
  only the user can read. The key never comes back to the window and goes to no agent, and no command that opens, copies or
  searches files touches a key file. Replace key and Disconnect are on
  the row, and Disconnect names what stops. A key Linear no longer accepts shows there and once in the Inbox, and nothing
  is asked until it is replaced. When Linear asks Mood Code to wait, it waits that long. Slack takes an app of your own: the row opens Slack's page with the manifest filled in, says where to
  install it and where its two tokens are, and checks both, that they are from the same app, and the app's permissions. The names of the triggers that use Linear or Slack show
  on their rows.
- **Source control** (spec `desktop/0019`): Settings → Source control shows Git (version, or why it is missing) and
  the source control providers GitHub, GitLab, Forgejo / Gitea and Azure DevOps (Bitbucket listed as coming soon),
  each with its CLI version, sign-in state, Install, Sign in and an on/off switch. Switching on a missing provider
  installs it with Homebrew in a terminal tab, shows "Installing…", and turns it on when the CLI appears. Switching
  GitHub off disables Issues and Create PR and hides Pull requests. When git is missing (including macOS without the Command Line Tools),
  the Git tab shows an alert with Install (`xcode-select --install`, or Homebrew), Check again, and git commands stop
  running instead of failing. Below them (spec `desktop/0059`): Commits; Pull requests (Create as draft, Use the
  repository's template, Write the title and description with the commit message agent, Open the pull request in the
  browser; only the template one on by default; the agent falls back to the template or the commits when it fails);
  and Branches: **Keep local main up to date** (off), which fast-forwards the local default branch to the remote's
  whenever Mood Code fetches, skipped when it has commits of its own or is checked out with uncommitted changes to
  tracked files.
- **Simulators** (spec `desktop/0020`): Settings → Simulators shows Xcode (`simctl`) and the Android SDK (`emulator`,
  `adb`) with versions, or what is missing and how to get it, and lists every iOS simulator (by runtime, newest first)
  and Android virtual device with its state, Open, Shut down and, for a shut-down iOS simulator, Erase after a
  confirm. The phone panel toggle, the command **Open simulator…** and **Window → Open Simulator…** open a
  searchable picker; a picked device boots in its own window (Simulator.app, Device Hub from Xcode 27, or the
  emulator's window), never in Mood Code's. Switches: **Agents can use simulators**, the panel toggle, and cold boot
  for Android emulators.
- **Simulator tools for agents** (spec `desktop/0032`): with **Agents can use simulators** on (the default) and Xcode
  or the Android SDK found, every new thread's agent gets `simulator_*` tools on Mood Code's built-in MCP server: list,
  boot (in its own window), install and launch an app, open a URL, read the screen as an accessibility tree with
  element refs, tap, type, swipe, press keys, take a screenshot (returned as an image) and shut down. They run Callstack's
  `agent-device` (pinned, checksummed, downloaded on first use with Node 22.12 or newer); the tools that act ask under
  Supervised. A simulator tool call shows as a card naming the action and device; a screenshot shows inside it and
  opens in the image viewer.
- **About and updates** (spec `desktop/0022`): Settings → About shows the version, build, Tauri and webview versions
  and links, and checks GitHub releases for a signed update (at launch, every 6 hours, or **Check for Updates…**),
  downloads it with progress and restarts into it. With automatic checks on, a found update downloads in the
  background at once; the rail footer's update item shows the progress, then a restart icon whose popover has the
  version, What's new, Restart now and Skip this version (spec `desktop/ui/0009`, replacing the "is available"
  toast). `pnpm release` opens a version bump pull request; merging it makes a workflow build draft releases for
  macOS, Windows and Linux ([release.md](../apps/desktop/docs/knowledge/release.md)).

- **Phone remote** (spec `desktop/0021`): Settings → Devices turns on an encrypted WebSocket server (off by default),
  lists the LAN and Tailscale addresses, pairs a phone by QR after an Allow with matching fingerprints, and lists and
  revokes paired devices. A paired phone lists, reads and drives threads (send, start, stop, approve, answer the
  agent's questions, snooze, settle, mark read or unread) with live updates, opens project terminals that also show as desktop tabs, and reads project files, all
  while the window is hidden. `packages/protocol/bin/mood-remote.ts` does the same from a terminal. The phone's thread
  list filters by environment (remembered across launches) and project in native menus, turns its header into the
  search field, and swipes a row to Settle or Snooze; a full swipe settles (spec `native/0040`), until Settings says
  otherwise. Opening a thread on
  the phone marks it read on the desktop too, and a long press marks it unread or read (`unread.v1`). A new thread starts
  in one bottom sheet: **Choose project** (or **No project**) with a search field, then the same sheet turns into the
  new thread view with the project's environment and branch and a composer that attaches photos, picks the model and
  effort, dictates and sends; the thread opens with the prompt already shown (spec `native/0041`). A thread's composer
  is one floating row (**+**, the prompt, mic, send) until the prompt wraps, then the prompt takes its own row above
  the buttons; **+** attaches images from the photo library, the camera or Files (spec `native/0042`). In a thread and
  in the new thread sheet, `/` at the start lists the desktop's commands and skills and `@` its files and folders in a
  list above the composer that filters while typing (`composer.v1`). An idle thread with an empty composer shows the
  **suggested prompts** as chips; a tap puts one into the composer and never sends it. **Queued** messages are listed
  above the composer, folded when there are more than two: each can be edited, sent now, moved or removed, and the list
  follows the desktop live. A row above the composer has **model and effort**, **access** and where the thread runs, each
  in a native menu (`threadChoice.v1`); a change during a turn applies from the next one and says so.
  A finished turn that changed files has a **changes card** under its reply (`turnChanges.v1`). It opens **Review
  changes**, which switches between **This turn** (or **Last turn**), **Thread** and **Uncommitted**; only Uncommitted
  shows staged and unstaged files and can commit and discard. A list or diff that is cut short says so. The file tree marks the thread's changed files
  and the folders that hold them.
  **Notes to the agent** (`reviewNotes.v1`): in any of these diffs a tap on a line, and a second tap for a range, opens a
  sheet to write a note. Notes show under their lines, can be edited or deleted, are collected across the files of the
  thread and stay on the phone until they are sent, also after a restart (at most 50 per thread). A bar with their
  number sends them all as one prompt and returns to the thread; discarding them asks first.
  A thread can be **renamed, pinned and forked** from its header menu or a long press on its row (`threadActions.v1`). A
  long press on a prompt copies it, **rewinds** the chat to it, with or without **restoring the files**, or forks from
  there, as far as the agent allows. A rewound prompt goes back into the composer with its images. While a turn's
  subagents run, a pill above the composer shows how many still run out of how many the turn started (`1/4`, a people
  icon); tapping it scrolls to the turn's first subagent, and the thread's row shows the same count (spec
  `_root/0070`; later the count takes in the sub-threads a turn starts too). Subagents started together fold into one
  card, as on the desktop: up to three agent avatars with a status dot each (then "+N"), "5 subagents", "2 working · 3
  done" and the elapsed time. It stays closed until tapped, even while they run; open, it lists each subagent with its
  status and time, and an entry opens its sub-thread. A lone subagent and side threads keep their own row (spec
  `native/0072`). Settings opens from the drawer as a sheet that pushes its own screens (spec `native/0043`), in two
  parts (spec `_root/0096`): **This phone**, kept on the phone, and one named after the paired desktop, which changes that
  desktop. A search field finds a setting on any screen by its label and opens that screen, and a row shows its current
  value. **This phone** has **Environments** (paired desktops with a status
  dot, Forget, **+** to pair another, and the environments the desktop reaches), **Notifications** (a switch each for a thread or
  job that needs you, a finished turn, a failed one and a usage limit; they count for in-app alerts and for push), **Security** (when to ask for Face ID, a
  fingerprint or the passcode: every time, after 5 minutes, which is the default, or never, which itself needs the check;
  it says when the phone has no lock), **Appearance** (System, Light or Dark;
  the desktop's themes as light and dark pairs shared through `packages/themes`; text size; terminal font size),
  **Keyboard** (Return sends or inserts a new line), **Microphone** (dictation language; Phone language falls back to a recognizer locale of the same language, US
  English for English, when the phone's own region has none), **Language**,
  **Organization** (one list or by project, sort by activity or title, the Settled section collapsed, expanded or
  hidden), **Thread rows** (which parts a row shows, titles on one or two lines, with a preview), **Swipes** (what the two
  buttons and a full swipe do), **Thread behavior** (confirm before settling, open the last thread on launch) and **About**.
  The desktop's part reads and changes its own settings (spec `_root/0044`): **Archived threads** (search, unarchive),
  **Provider
  accounts** (each account's state, a masked email and plan; **Sign in** opens the CLI's sign-in in a terminal tab on
  the desktop and says so, **Sign out** runs the CLI's logout there for Claude and Codex), **New threads** (default
  workspace: the main folder, while a project's own default is on its page; default model per account with its CLI default; default access
  level, Full access after a warning), **Source control** (the desktop's commit and pull request switches, how a pull
  request is merged, and keep local main up to date), **Worktree rules** (when a settled thread's worktree is removed),
  **Agent behavior** (titles and the other small helpers, suggested prompts, the fallback chain, usage limits, auto-settle,
  snooze options, simulators), **Sub-threads** (levels, how many at once, other providers, coordinators) and
  **Maintenance** (check for updates, continue after usage limits, keep the computer awake), and **Worktrees** lists them
  all. An account's **Models** can be favourites or hidden. Removing worktrees, and removing them sooner, asks first;
  letting coordinators approve is explained and asks for Face ID. A list that changed on the desktop meanwhile is shown
  again instead of written over. Paths, commands and tokens stay on the computer. The
  desktop accepts only the switches on its allow-list, and changes from either side show on the other at once.
  **Usage**, also in the drawer, shows the desktop's usage dashboard: **Usage** (24h, 7d, 30d or 90d; cost at full API rates or
  tokens; a bar chart; each provider's share) and **Limits** (each account's session and weekly windows with percent
  left, pace and time to reset).
  The phone app has a **drawer** like the desktop's rail (spec `_root/0096`). It opens with a right swipe or the button at
  the left of the header, which carries the Inbox count as a badge, on every page and on an open thread, which has the
  whole screen. It holds a search (bots and projects by name, threads by title, hidden projects included; one more row looks for the
  words in all messages), **New thread**, a **+** for a project, an automation or a session, the
  pages **Inbox** with its count, **Threads**, **Jobs** with how many need you, **Automations**, **Pull requests** and
  **Issues**, a foldable **Bots** group in the
  desktop's order (face with a status ring, name, what it does or did last, age, how many answers it needs, a mark for
  new suggestions; bold when unread, dimmed when paused), a **Pinned** group with the pinned
  threads, which are then left out of their project, the projects with their threads
  (status ring, title, age), threads without a project and a folded **Settled** group. A project folds with a tap, which
  is remembered; folded, it shows its thread count and most urgent ring. Its menu starts a thread, opens the project's
  page, its files and the search in them, and pins or hides it; hidden projects stand folded at the end. The footer has the paired desktop with its
  connection status (opens Environments), Usage and Settings. Files, changes, a diff, a sub-thread, a pull request, a
  terminal, a project, a search and an automation's page open over the drawer with a Back button and the back swipe. The app opens on
  Inbox, or on Threads when the desktop has no Inbox, or in the last thread with that setting on.
  **Bots** (`bots.v1`): a bot has a page beside the others, with its face, name and state in the header and a native menu
  (Message, New chat, Look around now, Pause or Resume, Mute, Mark as unread or read). It shows, each part only when it has
  something: **Waiting for your answer**, where approvals and questions are answered right there and triggers that
  someone proposed are read and answered; **Suggestions** (Start puts the text into a new chat's composer without sending
  it, Dismiss); **Chats and workers** with the home chat first and settled ones folded; the **Board** by column, where an
  item opens in a sheet with its note, comments, who asked and link, and can be marked done or handed to the bot;
  **Triggers** with when they run, the next and last run and a switch; **Channels and last look**; and what the bot does,
  its agent, access and projects. A **Message** button always opens the home chat, and a new bot says what to do first.
  A bot's chat is the thread screen with the bot's face and name, going back to its page. Every request says who asked
  for it and with which access it runs, and a prompt that came from GitHub, Slack, Linear or a trigger is shown apart
  from the person's own, with who, where and a link. Turning a trigger on first says when it runs, where it works and with
  which access. A proposed trigger is approved below its whole text, and only for the version that was read: if it changed
  meanwhile, the new one is shown first. Bots are created and edited on the desktop only.
  **Jobs** (`jobs.v1`) runs the desktop's job board: its four columns side by side with a swipe or a tab, a project
  filter, search and the finished jobs page by page. Above them stand what happened while you were away, the factory
  (start queued jobs or not, how many at once) and, on Done, what is ready to merge, landing branches and the last merge
  with **Undo** and **Keep it**. A job is added by hand with images, settings and done-when points, from a pasted list
  that is shown before anything is added, from a thread or from issues, and is queued as soon as there is room, in a wave,
  after certain jobs or at a time. A job's screen starts with what it needs: a plan to answer, a check to allow, a
  question, a conflict. Then come its report, proof, points, suggested follow-ups, files with diffs and notes to its
  agent, text, settings and timeline. Its buttons and menu hold only what the desktop allows then. Merging, stopping,
  taking it as it is, finishing with work left, throwing away and deleting first show what will happen, in the desktop's
  words; if the job changed since, nothing is done and the new state is shown. Queueing, starting and finishing can be
  undone from the banner for 15 minutes, and a merge stops when the branch changed after the yes. A thread that belongs to a job has a line that opens it, and who asked for a job, or wrote its
  text, is always named with the access it runs with. Cards are put in order on the desktop only.
  **Issues** (`issues.v1`) lists the GitHub issues of the desktop's projects and the Linear issues of its teams, by
  state, whose, label and order, with search and more on scroll; several can be picked and added as jobs. An issue opens
  with its text and comments, and makes a job, opens the job it has, or starts a thread whose first message is prepared
  and marked as written by the issue's author.
  **Simulators** (`simulators.v1`): a paired phone lists, boots and shuts down the computer's simulators and emulators,
  from the drawer or a thread's menu. It watches one, and taps, swipes, types, presses keys and opens links in it. The
  list says which thread uses a device. A tap shows at once where it landed and that it is on its way, as it can take
  some seconds; when the last picture is older than 5 seconds, the phone says so. Watching stops when the app or the page
  is left. Shutting down asks first.
  **Notifications while the app is closed** (`push.v1`): a phone that is not connected can get one when a thread needs
  you, finishes, fails or stops at a usage limit. They are off by default, go through Expo and Apple or Google, and never
  say which thread ([ADR 0032](adr/0032-a-notification-names-nothing.md)). A tap opens the app, connects and goes to the
  thread or job, or to the Inbox when it is gone. A build without an EAS project id has none of this.
  **Risky actions** first ask for Face ID, a fingerprint or the phone's passcode: opening a terminal, letting coordinators approve, giving new threads,
  one thread, a project, an automation or a bot's trigger Full access, adding a folder as a project, deleting a worktree
  whose work would be lost, merging a pull request, jobs, a worktree or a sub-thread into its parent, undoing a merge of jobs, deleting an automation, removing a project with its threads, running a job's check that waits for a yes, taking a job as it is, starting somebody else's job as one's own, deleting a job's work, discarding a file and restoring files. One check counts for five minutes, also while the app is in
  the background, and a phone without a lock is let through.
  **Inbox** (`inbox.v1`) lists the desktop Inbox's
  Needs you, Working and Unread groups live; a swipe or a long press marks a
  row read or unread. A job that needs you shows there in place of its thread, also when it has no thread, counts in the Inbox number, and raises an in-app alert. A bot's chat shows there, and in in-app alerts, with the bot's face and name; a muted bot's chats
  raise no alert. **Automations** (`schedules.v1`) lists each automation's name, next run, Active or Paused and a dot
  for an unseen run; an automation opens its History (date, status, duration), a run opens in the thread chat with its
  composer, and a native menu runs it now, pauses or resumes it. Automation runs stay out of the phone's Threads page.
  With `automations.v1` the phone also makes and changes them. The **editor** starts with what the agent should do, a name
  that may stay empty, when it runs (a schedule, GitHub, after another one, a web call, more than one of them) and where,
  on which computer, with which agent and access; the rest is folded under **More options**. It says in one sentence what
  it will do and when it runs next. What was typed stays when the sheet closes, and when the automation changed on the
  desktop meanwhile both changes are kept and shown before the next save. A **test run** tries it at once. **Templates**
  show their command that runs first whole, before anything is made. An automation's page says what it is and has its
  runs, **Edit**, Test run, Duplicate, Delete and the switch for suggested improvements, which are read beside the old
  instructions and taken or refused. One switch pauses all automations. The desktop keeps the command that runs first,
  the rules for what is always allowed and the token of a web call: the phone only says that they are there. When an agent
  proposes an automation, a card in its thread opens the whole proposal, with commands letter by letter and the risky
  parts marked; it is approved only as it was read.
  **Projects** (`projects.v1`): a project has a page with its threads' count, **Files**, **Search in files**,
  **Worktrees**, its name, short name, colour and icon, pinned, hidden, and what new threads start with (agent, access, a
  new worktree). Removing it from the list first shows what goes and leaves the folder alone. **Add a project** browses the
  folders of the computer, or of an environment, with a filter, marks Git repositories and says which ones are added. A
  project of an environment can only be shown or hidden. Its file list marks changed files when a thread of the project
  works in that folder.
  **Files** (`filePieces.v1`, `docs/file-previews-design.md`): a file opens as what it is, with the same types as on the
  desktop: pictures with pinch and double tap, video, audio, PDF, HTML, Markdown, 3D models, tables, databases,
  notebooks, diagrams and fonts. The file's menu switches between preview and code, keeps the last choice per type, and
  lets one HTML page load web content. A file over 10 MB shows its size and **Load**, then progress and **Cancel**. What
  the phone cannot show opens in another app. A desktop without the capability keeps the "Binary file" message.
  **Worktrees** (`worktrees.v1`): a list per project and one in Settings with branch, size, threads and what is not merged
  or committed; the ones removed lately can be brought back. A worktree, also from its thread's menu, is merged into its
  base (as one commit or not, with or without deleting worktree and branch), merged into the parent thread, kept from being
  cleaned up, or deleted. Deleting and merging show the desktop's own look at it first, name the commits on no branch, and
  when anything changed since, nothing is done and the new look is shown.
  **Search** (`search.v1`): words in all messages of all threads, archived ones and environments too. A match opens its
  thread at that message, marked, with older and newer ones on scroll and a way to the newest. **Search in files** looks
  through a project's text with match case, whole word and regular expression, says when it stopped early or left files
  out, and a match opens the file at its line.
  **Import a session** (`sessions.v1`) lists the sessions made in a terminal, by agent and with a search, shows one to
  read, and imports it as a thread into its project, a new or another project, or none, to go on in the same session when
  the agent can. A page whose capability the desktop doesn't list is hidden.
  **Pull requests** (spec `_root/0045`, `pullRequests.v1`) lists the GitHub pull requests of the desktop's projects and its
  environments' projects, read with the desktop's `gh`: each row shows the project, title, number, author, labels,
  updated time, checks and review state; pull to refresh, scroll for more; native filter chips **Filters** (project),
  state (Open, Closed, Merged, All), scope (All PRs, Created by me, Review requested), **Labels** and **Author**. A
  pull request opens with its title, state, branch → base, description, checks, reviewers, changed files (each with
  its diff) and activity; its menu merges with a method the repository allows after a confirmation, approves, requests
  changes or comments (a sheet for the text) and opens it on GitHub. Offline, the last list and pull requests stay
  readable and the actions are off; GitHub errors (no `gh`, signed out, GitHub turned off) show as the desktop words
  them.
  A thread of a project on the desktop itself gets a **Git** button in its header (spec `_root/0046`, `git.v1`). Its
  native menu shows the branch with "n changed · n ahead" (or "not pushed yet"), **Commit & push**, **Commit, push &
  PR**, **Review changes**, **View pull request** when the thread has one, and **More** (Commit only, Push only,
  Switch branch). **Review changes** lists the staged and unstaged files with their status letter and +/− counts; a
  file opens its unified diff against HEAD, syntax-coloured with line numbers, and its menu has **Discard file**
  (confirmed; an untracked file goes to the Trash on the computer). The commit sheet chooses files (all at first), takes
  a message or **Generate**s one with the desktop's commit message generator (an empty message is generated on
  commit), warns on the default branch, and commits, commits and pushes, or also opens a pull request. Push and Switch
  branch ask first; a push is never forced and sets the upstream when missing, and switching is refused on a worktree
  thread. Results and errors show as banners; a new pull request's banner opens it. While an agent works in
  the folder the commit, push, discard and branch actions are off with a note, and the desktop refuses them too. All of
  it runs through the desktop Git tab's own code.
- **Environments** (spec `_root/0033`): another computer running Mood Code becomes an environment of this window. On it,
  Settings → Devices → **Pair a desktop** shows a single-use 16-character code (5 minutes) and a link; here, Settings →
  Environments → **Add environment** takes the address and code or the link, both screens show the key fingerprints, and
  the other computer Allows it; its Allow dialog says the pairing gives that desktop terminals and files there.
  Cancelling while it waits abandons the pairing. The **SSH** tab takes a host (suggested from `~/.ssh/config`),
  username and port, runs the system `ssh` with keys only, starts Mood Code there when it is not running (hidden;
  `xvfb-run` on Linux), turns its server on for this computer only when adding finds it off and says so (a later
  reconnect never does), shows the other computer's key to confirm, and pairs through a forwarded port without Allow;
  the tunnel reopens with backoff. Settings → Devices → Listen on **This computer only (SSH)** keeps the server off the
  network. The paired desktop is listed and revoked like a phone. Environments list their status (connecting, connected,
  offline with retry, needs update when the versions differ, updating, revoked), machine and accounts, and can be
  renamed, reconnected and removed; removing one asks it to forget this computer, and when it cannot be reached the
  toast says to revoke this computer there. When the other computer runs a different version and is reached over SSH,
  **Update** has its own updater check, download and restart, and the link reconnects when both versions match. Their
  projects show in the New thread dialog and the project filter under the environment's name; **Add project** asks
  which computer when there are environments, then browses the other computer's folders under its home. Their threads
  list in the sidebar with the environment's name and are driven from here (send, start, stop, model and access changes,
  approvals, Questions, settle, snooze). Offline environments keep their threads listed, greyed, and readable. A remote
  project's files open, edit and save in the file tree and editor; the tree creates, renames, copies, moves and trashes
  them on the other computer (its Trash) and refreshes when they change there. Its terminals (and **Open terminal** on
  the Environments page, in the other computer's home folder) run there as bottom panel tabs. Git, Search, Scripts,
  formatters and language servers are not available on remote projects yet. A paired phone sees the environments'
  projects and threads too, named by environment when there are two or more, its new thread sheet names each
  project's environment, and its terminals on a remote project run on that computer through this one; forks, pins, archive and queue
  edits on remote threads come later.
- **Environments as compute** (spec `_root/0048`): an environment also lends memory and CPU to this Mac's own threads.
  The composer footer's environment button (bottom left, beside branch and access; hidden without environments) picks
  where the thread's next turn runs: **This Mac** or a connected environment, with its free memory and CPUs and a
  warning when it has no signed-in account for the thread's agent. It is disabled while a turn runs. The choice is
  kept per thread, shown on the thread's hover card, and a new thread takes its project's last choice. Before each
  turn the project (files git does not ignore; `.env*` only when the project's **Send .env files to environments**
  is on) is copied to `~/.mood-code/mirrors/<project id>` there with rsync over SSH; the agent runs in that copy with
  the other computer's account, streaming, approvals and Questions as usual. After the turn (or Stop) the changed,
  created and deleted files come back; a file that also changed here keeps this Mac's version, and the notice lists
  it with **Compare** against the agent's copy. Git stays on this Mac, and Restore files undoes what came back.
  If the environment drops mid-turn nothing is applied and the notice offers **Run on This Mac**. Pairing-link
  environments are listed but need SSH for now. The phone's thread composer has the same choice in a native menu,
  and its environment filter counts a thread where it runs.
- **Worktree per thread** (specs `desktop/0053`, `desktop/0067`): every new thread in a git project starts in its own
  worktree by default; the New thread dialog's Checkout switch can still pick **Main folder** or **New worktree**
  with a base branch (default the checked-out one). Settings → Projects → Worktrees lets a project opt out and holds an
  optional setup command; a project whose last thread ran on an environment and a folder that is not a git repository
  keep Main folder. On the first send Mood Code runs `git worktree add` under
  `<app data>/worktrees/<project id>/<slug>` on a new branch `mood/<slug>`, copies the git-ignored files that match the
  project's `.worktreeinclude` (gitignore syntax, default `.env*`; none of them when somebody else asked a bot for the work), and runs the setup command in a terminal tab. The
  thread's agent, terminals, Files tree, Git tab, Quick Open and editor then use the worktree. The thread row and
  header show the branch with a worktree icon. The thread menus offer **Merge into <base>** (squash or merge commit;
  refused with the conflicting files, nothing touched, when the branches conflict or the worktree has uncommitted
  changes; **Delete the worktree**, on by default, moves the thread to the project folder afterwards, and **Delete the
  branch**, off by default, deletes the merged branch with it), **Create pull request**, **Open worktree in Finder** and **Delete worktree**, which states the uncommitted
  changes and unmerged commits first, asks a second time before losing uncommitted changes, is refused while the agent
  runs, keeps an unmerged branch and prunes git's record. Archiving such a thread offers to delete its worktree;
  Settings → Projects lists the project's worktrees with size, merged and stale (no thread uses it, or its folder is
  gone) and Delete. A worktree thread runs on This Mac only. The phone's new thread sheet toggles **New worktree from
  <branch>** on the branch line, defaulting to the project's setting.
- **Worktrees page** (spec `desktop/0059`): Settings → Worktrees holds the defaults for every project. Worktree
  location (a folder; empty is `<app data>/worktrees`; existing worktrees stay put and are still listed). Start from
  remote (on): fetch the base branch's remote (its upstream, or `origin`) with a 30 s limit and branch from its tip,
  falling back to the local branch quietly without a remote or offline. Branch prefix (default `mood/`, empty for
  none; the folder is named after the branch's last part). Cleanup: delete a worktree when its thread is deleted
  (unless another thread uses it; on); delete worktrees whose branch is merged into the default branch, locally or on
  `origin` (a branch that never moved is not counted as merged; on); delete worktrees whose threads have been
  inactive for N days (default 30; off). Deleting a worktree deletes its threads' turn snapshots. When every
  thread in a worktree is settled, Mood Code removes it after some days (default, 14 days after the last one was
  settled; 0 removes it at once; restoring a thread stops the count; a sub-thread that closed by itself never starts it),
  asks, or keeps it; removing keeps the branch and
  skips uncommitted or unpushed work. No cleanup removes a pinned
  worktree, one with a pinned thread, one with a busy terminal, or one with unsaved text in an editor tab of any window.
  A message to a thread whose worktree a cleanup removed makes the worktree again from its branch and says so in the
  thread: from the base when the branch is gone, from the default branch when both are, and in a new folder when
  something is left at the old one. When that fails, the thread shows the error with **Continue in the project folder**,
  and the text that was typed goes along with the next message that gets through. A worktree made again is not removed
  as merged until its branch moves or its threads are settled. A thread with a worktree, or with one to get back, runs
  on this Mac only. The section lists every worktree with its threads and state, and Remove all
  settled takes the clean ones. Threads that share a worktree count as one: it is not removed while any of them runs,
  and a rewind is refused while another one runs there. The merged, inactive and settled rules run at launch
  and hourly (the first two also when switched on, the settled one never sooner than the next hour), skip running threads, and
  never delete a worktree with uncommitted changes (checked right before) or a branch. No automatic or bulk removal
  takes a worktree with ignored files that would be lost: any ignored file without an identical copy in the project
  folder, apart from generated folders (`node_modules`, `target`, `dist` and the like), `.DS_Store`, `*.log` and
  `*.tsbuildinfo`. The list, the delete and the merge dialog say how many. A message sent to a thread while its
  worktree is being removed waits, then runs where the thread works by then.
- **Unused worktrees** (spec `_root/0095`, part C): a worktree that Mood Code made and nobody changed (no changed or new
  file, no commit) is left out of the sidebar, its branch rows, Settings → Worktrees, the thread's header and menus, and
  the pickers. It shows up at the first edit, or once a turn, a command in its terminal or the Git tab finds a change.
  Work done there by hand is found at launch or within the hour, also when something keeps the worktree from being
  removed. When all its threads were idle for 30 minutes, or at once when the last one is settled, archived or deleted,
  Mood Code removes it with its branch and says nothing. It stays while a turn runs or waits, a sub-thread may still
  merge into it, a job holds it, it or a thread in it is pinned, or a terminal, an open file, an IDE window or a language
  server uses it, or any program runs in its folder other than the agent itself. It also stays, and shows again, when it
  has a stash, a pushed or renamed branch, a merge or rebase under way, a commit that no other branch holds, ignored
  files that would be lost, or an answer from Git that is not clear. All of that is checked again right before the
  removal, and the branch goes only while it points at the commit it was made from. The next prompt, from the desktop or
  the phone, brings the worktree back: same folder, same branch name, same commit, with the `.worktreeinclude` files, and
  the setup command runs again. The turn waits and shows **Bringing the worktree back**. When the branch name or the
  folder is taken by then, it gets a new one and the thread says so. Turn snapshots stay, so files can still be rolled
  back. A thread that goes on in the project folder instead leaves its snapshots behind. Worktrees from before this was
  added, those of automation runs, and those made by hand or by another tool, are never hidden or removed by it.

- **Saved prompts removed** (spec `desktop/0059`, superseding `desktop/0052`): there is no Saved prompts section, `/`
  entry, palette command, terminal tab item or Save as prompt. On the first launch after the update, anyone who had
  saved prompts gets them written to `saved-prompts.md` in the app's data folder (name, kind, scope and text; an
  existing file is never replaced), with a one-time notice that has Reveal in Finder. The prompts stay in `state.json`
  until the file is written.
- **Languages and time format** (spec `desktop/0024`): the desktop app speaks English and German (Lingui, PO catalogs),
  picked in Settings → Appearance → Language (System, English, Deutsch) and applied at once, native menu bar included.
  Time format (System, 12-hour, 24-hour) drives every clock time and date the app prints.
- **Phone app languages**: the phone app speaks English and German too, following the phone's language or its
  Settings → Language (Match system, English, Deutsch). Connection and pairing errors stay in English.

## Planned, in order

1. Terminal: command blocks from the shell marks, argument completion from Fig's MIT autocomplete specs.
2. Editor intelligence: Problems panel, clickable `file:line:col` in terminal output, Save As. DAP
   last.
3. Agents: diffs of agent edits in the editor, handing a thread between agents.

## Open questions

- Licence: MIT/Apache-2.0, or GPL-3.0 (the only choice that allows copying Zed code).
- Billing for headless CLI runs is set by each vendor and has changed during 2026; re-check before release.
- Tauri identifier is `io.github.bayarjawkhlan.moodcode`. It is hard to change later (app data folder, keychain,
  signing), so decide before the first public build.
