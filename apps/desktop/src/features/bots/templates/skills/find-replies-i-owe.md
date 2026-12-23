---
name: find-replies-i-owe
description: Find messages, reviews and mentions that wait for an answer from the owner.
---

# Finding the replies the owner owes

## Look

- GitHub: `gh search prs --review-requested=@me --state=open`, `gh search issues --mentions=@me --state=open`, and
  comments on the owner's own pull requests.
- Slack and mail: only when your agent has their tools and the owner chose them.

Go back 14 days on the first run, and to your last look after that.

## Does it wait for the owner?

Yes, when a person asked them something, by name or in a direct message, and the owner has not answered. No:

- they answered somewhere else, for example by merging or in another thread. Check before you list it.
- it was sent to a group and someone else took it
- it comes from a machine: build mail, newsletters, bots
- the owner said "ignore this" before. Keep those in memory.

## Order

1. Someone cannot go on without the answer.
2. A date was named.
3. Oldest first.

## Report

```
5 replies wait for you

1. @tom is blocked: "rebase or merge?" on cors#210 · 2 days
2. @maria needs numbers for Thursday (Slack, link) · 1 day
…
Gone since yesterday: 3
```

One line each, with the question in their words, shortened. Offer a draft for the ones that need more than a yes or no.
When there is nothing, write "Nobody is waiting for you" and stop.

## Do not

- Do not send, react, mark as read or archive anything.
- Do not nag: after an item was listed three times, ask once whether to drop it.
- Do not repeat private messages anywhere but here.
