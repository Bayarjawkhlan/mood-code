# 0030. A job is reviewed on the builder's own account

- Date: 2026-12-24
- Status: Accepted

## Context

Spec `_root/0090` had a job reviewed by another provider when there was one, because a second model family misses
different things. On 2026-12-24 a job on a paid account was reviewed on a Codex account with a free plan that the owner
had connected for something else. Nobody had picked it, and the review spent its limit. Spec `_root/0095` decides who
reviews.

## Decision

- **The reviewer is a fresh, read-only session on the account and the model that built the job.**
- **The user can pick another**: for one recipe, or for all jobs in Settings → Threads → Jobs are reviewed by. The recipe
  goes first. When that one cannot run, the builder's account reviews.
- **No other account is tried.** When neither can review, the job goes to Needs you and the card says why: the account is
  gone, signed out, or its agent cannot be kept from writing.
- **What was not reviewed says so**, and no landing rule merges it.

## Why

An account is money and a limit that belongs to the user, so Mood Code spends only the one they gave the job. The reviewer
does not see the builder's chat and gets the diff, the job and the check, so it judges the work with fresh eyes also on
the same model.

## Cost

- The same model may share a blind spot with the builder. Whoever wants a second model family has to pick one.
- A job built by Gemini, OpenCode or another agent that cannot be held to reading has no reviewer until the user picks one.
- The review counts against the same usage limit as the work, so it can wait for the same reset.

## Alternatives

- Another provider first, with a list of accounts to leave out: it still spends an account nobody chose for this.
- Ask at each job: a question at a moment when the user has just handed the work over.
