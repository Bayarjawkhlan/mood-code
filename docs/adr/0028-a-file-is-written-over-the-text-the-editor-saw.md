# 0028. A file is written only over the text the editor saw

- Date: 2026-12-24
- Status: Accepted

## Context

Agents write files while the user edits them. Until spec `desktop/0091` the editor saved whatever it held, so a save could
replace what an agent had written a second before, and a reload could throw away what the user had typed. Replace in files,
rename, quick fixes, imports that follow a moved file and staging single lines all write as well, some of them to hundreds
of files at once. Each of them needed the same answer to "is this still the text I worked from?".

## Decision

- **One place reads and writes the user's text files**: `workspace/text.rs`. Reading gives the text, its format (encoding,
  byte order mark, line endings) and its **version**, a hash of the bytes. Writing takes the version the text started from
  and answers `Changed` when the disk holds another one. Nobody gets to skip that comparison without the user choosing to.
- **The format is kept.** Text is `\n` inside the app, and the endings, the encoding and the byte order mark go back as they
  were. An encoding the app cannot write opens for reading only.
- **Changes to many files go through one engine**, `workspace/edits.rs`. Everything is checked before the first write. What
  is needed to undo it is on disk first, in `<data dir>/edits`, readable only by the user, 20 changes per folder for a week.
  Undo has the same rule: a place that changed since is left alone and named.
- **Unsaved text is kept outside the project**, in the window's folder in the data folder, about a second after a key.

## Why

A question before every risky save would be answered with a reflex. Comparing a hash costs a read of a file that is about
to be written anyway, and it only asks when there is something to decide. File dates are not enough: two writes can share
one, and tools set them. A lock would not be respected by an agent or by Git.

## Cost

- A save reads the file again first, and a very large one takes longer.
- Between the comparison and the rename another program can still write. The gap is as short as the app can make it, not zero.
- A file with more than one hard link is written in place, so a crash in that moment can cut it short.
- Files over the size limit and unknown encodings cannot be changed in the app.
- Every new feature that writes a user's text file has to carry a version along.

## Alternatives

- Compare file dates: cheaper, and wrong often enough to lose work.
- Merge silently: it saves a question and can produce text neither side wrote. **Merge both** is there, as the user's choice.
- Use Git for undo: not every folder is a repository, and the user's index and history are not the app's to change.
