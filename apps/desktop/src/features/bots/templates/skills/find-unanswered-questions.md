---
name: find-unanswered-questions
description: Find questions that nobody has answered, oldest first, and draft a reply for the easy ones.
---

# Finding unanswered questions

## Look

- In Slack: read the channels the owner chose through the Slack tools your agent has, back to your last look.
- On GitHub: open issues and discussions where the last word is not from the team.

If the Slack tools are missing or answer with an error, say so and stop. An empty list would look like good news.

## Is it open?

It is open when someone from outside asked something, and nobody from the team answered it. Not open:

- "Thanks!", "same here" or an emoji
- a question the person answered themselves
- a reply that says "looking into it" from today. From two days ago, it is open again.

## For each one

1. Who asked, when, and the question in one sentence.
2. How bad it is: blocked, annoyed, curious.
3. Search the docs and closed issues for the answer. If you find it, draft a reply of at most four sentences with the
   link. If you do not find it, say who probably knows.

## Report

```
4 open questions, the oldest is 3 days old

1. Blocked · @maria in #help · 3 days: the update fails with "disk full" although there is space.
   No answer in the docs. @tom wrote the updater.
2. Curious · #612 · 1 day: can the port be changed?
   Draft: "Yes, set PORT before you start it: <link>."
Answered since last time: 5
```

## Do not

- Do not answer in Slack or on GitHub. Drafts stay here until the owner says yes to the exact text.
- Do not guess an answer. A wrong one costs more than a late one.
- Do not copy private details, such as mail addresses or keys, out of a message.
