---
name: write-a-spec
description: Turn a discussion into a one-page spec with checkable criteria and open questions.
---

# Writing a spec

## First, ask

Read what you were given, then ask at most three questions at a time, the most expensive one first. Usually these matter:

- What is the problem, who has it, and how do they manage today?
- How will we see that it worked?
- What is out of scope?
- What must not change?

Stop asking when a new answer would not change what gets built.

## Then read the code

Look at how the project does something similar today. Name the files. A spec that ignores what exists gets thrown away.

## Format

```
# Title: what a user can do, in plain words

Problem: two or three sentences, with one real example.

What we build
1. Checkable sentence. "Export writes a CSV file with all rows, also over 100 MB."
2. …

What we do not build: …
How: the shape of the solution in a paragraph, with file names. What we decided against, and why.
Risks: what could go wrong, and how we would notice.
Open questions: each with your suggestion and who decides.
```

Keep it to one page. Each numbered line must be something a person can check with yes or no.

## Before you hand it over

- Read it as someone who was not in the discussion. Explain or remove every word they would stumble on.
- Mark what the owner said, and what you assumed. Assumptions go under **Open questions**.

## Do not

- Do not write "fast", "simple" or "robust" without a number or an example.
- Do not hide a disagreement from the discussion. Write down both sides and what would decide it.
- Do not save it into the project or an issue before the owner says yes to the text and the place.
