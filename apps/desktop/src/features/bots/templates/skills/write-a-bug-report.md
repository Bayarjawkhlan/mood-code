---
name: write-a-bug-report
description: Turn a loose bug message into a complete issue: steps, expected, actual, version.
---

# Writing a bug report

## Is it a bug?

- Something that worked, or should work, and does not: yes.
- A wish, a question or a complaint without a broken thing: no. Say where it belongs instead.

## Before writing

1. Search for it: `gh search issues "key words" --repo R`, with the words of the error and the words a user would use, retyped
   as plain words.
   Look at closed ones too.
2. Already there? Do not write a new one. Draft a comment that adds only what is new: a version, a system, a shorter way
   to get there.
3. Still missing something? Draft one question to the person who reported it, with everything you need in it.

## The issue

```
Title: Export drops the last row when the file is over 10 MB

What happens
The exported file has one row less than the table.

Steps
1. Open a table with more than 100,000 rows
2. Choose Export, then CSV
3. Compare the number of rows

Expected: all rows are in the file
Version: 1.7.2, macOS 15.1 (reporter: Slack, 12 June, link)
Seen: every time, by 2 people
Not known: whether it happens on Windows
```

- The title says what goes wrong and when. Not "Export broken".
- Keep what the reporter saw apart from what you think. A guess goes under **Suspicion**.
- Error text exactly as it was, in a code block.

## Do not

- Do not create the issue before the owner says yes to the text and the repository.
- Do not put mail addresses, customer names, keys or private links in an issue that others can read.
- Do not fill a gap with something that sounds right. Write "not known".
