# 0024. The GitHub channel polls through `gh`, and Rust gates it

- Date: 2026-12-12
- Status: Accepted

## Context

Spec [_root/0076](../specs/_root/0076-bots.md) phase 3 lets people mention a bot on GitHub and lets GitHub events
start its triggers. Mood Code has no server, so webhooks (which need a public URL) are out. Anyone on the bot's Who
can ask list can make it run commands on this Mac with the owner's access, so who may reach the agent cannot be left
to the prompt. Open were: how to read GitHub, where the read position lives, where the list is checked, and how a
reply gets back.

## Decision

- One Rust loop (`bots/github/`) polls every 60 s on the wall clock, for every bot that is not paused, through
  `gh api -i` with the owner's existing `gh` sign-in. Per repository it reads only what the bot's channel and
  triggers need: issue comments, review comments and issues with `since`, and short newest-first lists (open pull
  requests, issue events, failed Actions runs) with an ETag.
- The cursors (per endpoint `since` and ETag), the keys already handled, the activity log and the request queue live
  in `bot-channels.json` in the app data folder, beside `bots.json`. A repository's first read starts at that moment;
  after sleep the loop catches up from the cursor but never more than 24 h back. A repository dropped from a bot
  loses its cursor.
- GitHub's limits are per account, so a rate limit pauses every bot: until the reset when none are left, until
  `Retry-After`, or doubling from 60 s for limits that give no time; polling also pauses below 200 calls left.
- The Who can ask check runs in Rust on the author's login before any prompt is built. Someone not on the list is
  dropped silently and logged; the owner is recognised by the `gh` login, and while that is unknown nobody is
  admitted. Admitted requests carry the access Rust computed (the person's level, never above the bot's others'
  access) and a prompt whose outside text is wrapped as untrusted.
- The web view takes each queued request once and runs it in the bot's chat, lowering the session's access for that
  turn. When the turn ends it hands the reply to Rust, which posts it once, as the owner, with the asker and the bot
  named and a hidden marker that makes every bot skip the comment.

## Why

- `gh` is already how Mood Code reaches GitHub (issues, pull requests, Agent Hub installs); the owner signs in once
  and no token is stored by Mood Code.
- With `since` and ETags an idle repository costs only 304 answers, which GitHub does not count against the limit.
- A file Rust owns, outside the vault and outside `state.json`, keeps the read position out of reach of agents and
  of the web view's saves, and survives restarts without re-answering old mentions.
- Checking the list in Rust means a prompt for a stranger never exists, whatever the web view or the agent does.

## Cost

- Requests arrive up to a minute late and only while the Mac is awake and Mood Code runs; a day-long gap loses older
  mentions.
- Replies post as the owner's account, so they rely on the signature and marker to read as the bot's.
- The bot's handle is not a GitHub account: `@moss` may notify a real user named moss.
- Each watched repository costs up to six calls a minute; many bots on many repositories can reach the limit, which
  then pauses all of them.
