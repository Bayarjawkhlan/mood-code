# 0026. Every bot prompt says who it is for, and an unknown asker gets the least access

- Date: 2026-12-23
- Status: Accepted

## Context

People other than the owner can start a bot through GitHub, and what they write runs an agent on the owner's Mac. Specs
`_root/0076` and `_root/0088` give those requests an access level of their own. The code first worked that level out
from the request of the current turn, and a turn without a request counted as the owner's. A security review found three
ways around it: a turn that went on after a usage limit, a worker's report put in front of the owner's next message, and
a board item that somebody else had written. In all three the request was lost on the way, and a lost request meant full
trust.

## Decision

- Every prompt in a bot thread carries who it is for: the owner, or a request with its access. It is set where the
  prompt is made and passed on whenever a turn starts, resumes, falls back, hands off or wakes another thread.
- A prompt without that mark is treated as somebody else's and runs Supervised.
- "Owner" is set only where a person types or clicks in the app or on a paired phone. A comment from the owner's own
  GitHub account does not count, because an agent on this Mac can write one. It runs Supervised.
- A trigger the owner wrote keeps its access for events of the owner's account that carry no request in words: a failed
  check, a pull request, a release.
- Somebody else's turn runs only on an agent that is held to the project's folders, because its answers are public.
  An agent that cannot be held refuses such a turn until the owner allows it for that bot.

## Why

A forgotten mark is a mistake that will happen again, in code that is not written yet. With this default it costs an
approval the owner did not expect. With the old one it gave a stranger the owner's access without anyone noticing.

## Cost

- The owner approves commands for their own `@bot` comments on GitHub.
- Bot prompts that were waiting in the queue before this version run Supervised.
- Only Claude Code, Ollama through it, and a recent Codex answer other people without the extra switch. A new adapter
  has to prove that it holds before it may (`apps/desktop/docs/rules/rust/agents.md`).
- Every new way to start or continue a turn has to pass the mark on, or its turns run Supervised.

## Alternatives

- Reading the level from the chat: chats are shared, and one chat can hold turns of the owner and of somebody else.
- Telling the agent in its prompt who asks: a prompt is not a boundary, and the text of the request can argue with it.
- A separate chat per person only: board items, workers and reports still cross from one chat to another.
