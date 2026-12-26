# 0033. Slack and Linear are live connections of the desktop app

- Date: 2026-12-24
- Status: Accepted
- Extends: [ADR 0024](0024-github-channel-polls-through-gh.md)

## Context

Spec [_root/0095](../specs/_root/0095-connections-job-kinds-onboarding-voice.md) part E lets bots start from Linear and
Slack. Both need a key, which GitHub did not, because `gh` holds that one. Mood Code still has no server, so Slack
cannot call it. A message in Slack or a comment in Linear is written by somebody else and can end in a commit on the
owner's computer. Open were: how the events arrive, where the keys live, who may ask, and who pushes.

## Decision

- **Slack** uses Socket Mode: `apps.connections.open` and one outgoing websocket for the workspace. Every envelope is
  acknowledged before anything is done with it. The app is made from a manifest that asks for the eight scopes in use
  and the event `app_mention` alone, so it never gets the other messages of a channel. A message has to start with
  `@Mood Code`, also in a thread, and every answer says so. An edited message starts nothing. After a break the allowed
  channels are read back, at most 24 hours. They are read from the last moment Slack is known to have heard Mood Code: each ping
  carries its time, and only a ping that was answered moves that moment on. The clock alone would skip what was said
  while the computer slept on a dead connection.
- **Linear** is polled every 60 seconds with a personal API key, only while a trigger needs it, with a cursor for each
  trigger. For a label the issue's history says who added it. When it names nobody, nothing starts.
- **The keys** are kept by Rust like the pairing keys, and no agent, log or export gets one. An agent also gets no tool
  that reads Slack or Linear.
- **Who may ask** is decided in Rust before a prompt exists, by the stable id of the Linear or Slack user. Names are
  only shown. The run gets the lowest of the person's level, the trigger's level and the bot's level for others. The
  rest of the gate is that of ADR 0024: dropped events are logged without their text, and outside text is marked as data.
- **Handled events** are written to `bot-services.json` before a run starts. A request has one answer, also after a
  failure, posted where the request came from. An answer that did not get through is tried again for a day. Linear takes
  an id for the comment, so that is safe. Slack does not, so there it is tried again only when the error proves that
  nothing was posted, and otherwise the thread says that the answer may be missing. In Slack the message gets an 👀
  reaction as soon as its run is accepted, and a reaction that fails changes nothing else. Linear stays silent until the
  answer, because every comment there sends mail to everybody on the issue.
- **Mood Code pushes, the agent does not.** When the trigger's switch is on, Mood Code opens a draft pull request after
  the run. The switch is off by default and never exported. Mood Code never merges.
- **A pull request is made from files, not from commits.** Mood Code makes, moves and takes back no commit in a bot's
  worktree. It reads what the files hold now and lays that on the start commit of the run. The result is one commit by
  the owner's GitHub account on a new branch `bot/<bot>/<name>`. A branch that is there already is never moved, also when
  somebody made it a moment ago. The bot writes the title and the text, and its commits stay on the computer.
- **Git never runs in a folder the agent can write to.** The agent can write to the worktree and into the project's Git
  folder. Mood Code reads the worktree with plain file reads that follow no link, and works out `.gitignore` itself.
  Git runs only in a private repository in the app's data folder, made for one pull request and deleted after it. It
  gets no settings of the project or the user, and no hook or filter. What Mood Code tells Git and what Git answers goes
  through pipes, and neither uses the shared folder for temporary files, which an agent's leftover program can write to.
  Every file is read once, and what was checked is what goes out.
- **Only what was noted before the run is believed.** When the worktree is made, Mood Code notes in its own data folder
  where it is, the start commit, the content of every file by its hash, the ignore rules, and the ignored files it copied
  in. What differs from that at the end is the bot's work.
- **The start comes from GitHub.** The private repository gets the branches of the address that was pinned when the owner
  turned the switch on. When the start is on none of them, there is no pull request. No note in the project counts, and
  neither does a commit GitHub would hand out by its hash without having it on a branch.
- **Some work stays here**, and the answer says why: a file that looks like a password or key, a link that leads out of
  the repository, a second name (hard link) for a file, a Git repository inside the worktree, a file that needs a filter
  such as Git LFS, more than 1,000 files, more than 10 MB in one file or 50 MB in all, a run that ended on another
  branch or in the middle of a merge. Ignored files, and files that were there before the run without being on GitHub,
  are left out, and the thread names those somebody could miss.
- **The owner's ignored files are known by hashes of what is in them.** These are the files of `.worktreeinclude` and
  every ignored `.env*`. When the run begins, Mood Code notes each of them as a whole, and each value, address password,
  key and long line in it. A run stays here when one of these is in a changed file, its name, the title, the text or the
  branch name, unless the same file had it on GitHub. The hold names the changed file and never the value. Values from a
  tracked sample such as `.env.example` do not count. A worktree for somebody else's request gets none of these files,
  and the agent may not read them in any checkout of the project.
- **The bot's words go out in the owner's name**, so they are only text. Who made the pull request stands above them,
  where nothing they leave open can hide it. `@name`, `#12` and issue ids after words like "Fixes" get a character
  nobody sees, and links to GitHub go through `redirect.github.com`, so that nobody is called and nothing is closed.
- **A public repository learns nothing about the request**: no link to Slack or Linear, no name of a person or channel
  and no Linear title, also not in the branch name. A repository that GitHub does not clearly call private is public.
- **What GitHub acts on by itself is pushed by the owner.** A run that adds, changes, renames or deletes something under
  `.github/workflows/`, `.github/actions/`, any `action.yml` or anything else under `.github/` besides Markdown,
  `CODEOWNERS`, `FUNDING.yml` and the templates for issues and pull requests opens no pull request. The same holds for the
  files of other build services, such as `.circleci/`, `.gitlab-ci.yml` or a `Jenkinsfile`. Names are compared the way a
  Mac folds them.
- **A bot's pull request starts nothing.** Events of a pull request or a branch that Mood Code pushed for a bot are
  ignored, for bots and automations. The text of the pull request has a mark, and because that can be edited away the
  branch and the number are kept in `bot-pull-requests.json` too. A comment somebody writes there still counts.

## Why

- Socket Mode is the only way to hear Slack without a public address, and the app belongs to the owner's workspace.
- Polling matches the GitHub channel. Linear's webhooks need a public address too.
- A display name can be copied by anyone in the workspace, an id cannot.
- A workflow in a pushed branch runs with the repository's secrets before anybody has looked at it.
- The path that pushes a job's branch trusts the project's own Git settings. That is right for the owner's jobs and
  wrong for work a stranger's message started.
- Two earlier versions let Git work in the agent's folders with everything known turned off. Both reviews found more ways
  in: settings, hooks, a changed `.git` file, commits of the owner that went along. Files have none of these.

## Cost

- The setup has two tokens and three steps in Slack.
- Nothing is heard while the computer sleeps, and what is older than 24 hours is lost. A mention from that time inside an
  old thread the bot never took part in is not found.
- Linear comments are posted as the owner. They name the bot and carry a marker, and their ids are remembered.
- Every pull request downloads the history of the repository's branches (commits only) and the list of files at the
  start. A large repository takes longer, and after five minutes Mood Code gives up.
- The user's Git settings do not count: only github.com works, a proxy has to be set in the environment, and the commit is
  not signed.
- The bot's separate commits are not in the pull request.
- Mood Code cannot tell where a file's content came from. When a bot copies something into the worktree, or merges a
  branch the owner has not pushed, that is its work like everything else. An agent with Full access can also change Mood
  Code's own notes, but it could push without them just as well.
- What an agent changes on purpose is not recognised: a value it encodes, splits or shortens passes the check for the
  owner's files, and so does a request it describes in other words in a public repository. Of a private file over 1 MB
  only the first part is known piece by piece, and of each list the first 500 files.
- Workflows that are in the repository already can run the changed code, for example its tests, as soon as the draft is
  open. The trigger editor says so.
- Claude Code closes the owner's files to its own tools for reading and searching. A command is not stopped but asks the
  owner first when such a file is in the folder. Codex closes them to every command as well. The other agents can close
  nothing, and work for other people only when the owner allows them to read everything.
- Windows has no way to hold a folder open while its files are read. Mood Code checks the path before and after instead.
- An older version keeps the bot when it saves `bots.json`, but drops what it does not know: Linear and Slack triggers,
  the people of Linear and Slack on Who can ask, and where a trigger opens pull requests. Those have to be set again,
  and until then the bot does less. That a bot does not commit its work is kept in `bots-without-commits.json`, because
  a missing value there means that it does.
