# File previews in Mood Code

Date: 2026-12-29
Status: Built

Mood Code will preview video, audio, 3D models, tables, notebooks, SQLite databases, Mermaid diagrams, fonts and more
image formats, next to the HTML, SVG, image, PDF and Markdown previews it has today. A file will show as a card in the
thread and at full size in an editor tab. HTML and Markdown will open rendered in the editor, with a switch to the code.
The work covers the desktop app, projects on another computer and the phone app. All of it is
built: the editor tab, the cards, the new viewers, files from another computer and the phone.

## File types

| Files                                       | Today                                           | Planned                              |
| ------------------------------------------- | ----------------------------------------------- | ------------------------------------ |
| `html`, `htm`                               | Page in the thread, text in the editor          | Also rendered in the editor tab      |
| `md`, `markdown`                            | Card in the thread, text in the editor          | Also rendered in the editor tab      |
| `svg`                                       | Card in the thread, text in the editor          | Also rendered in the editor tab      |
| `png`, `jpg`, `jpeg`, `gif`, `webp`, `avif` | Card in the thread, "Binary file" in the editor | Also in the editor tab               |
| `pdf`                                       | Card in the thread, "Binary file" in the editor | Also in the editor tab               |
| `mp4`, `webm`, `mov`                        | None                                            | Video player                         |
| `mp3`, `wav`, `m4a`                         | None                                            | Audio player                         |
| `glb`, `gltf`, `stl`, `obj`                 | None                                            | 3D viewer                            |
| `csv`, `tsv`                                | Text only                                       | Table                                |
| `ipynb`                                     | Text only                                       | Rendered notebook                    |
| `sqlite`, `db`                              | None                                            | List of tables, and the rows of each |
| `mmd`, `mermaid`                            | Text only                                       | Drawn diagram                        |
| `ttf`, `otf`, `woff`, `woff2`               | None                                            | Sample text in the font              |
| `ico`, `bmp`, `heic`, `tiff`                | None                                            | Image                                |

These types get no preview in this version: `docx`, `xlsx`, `pptx`, `zip`, `tar`, `gz`, `fbx`, `ply`, `3mf`, `step`,
`stp`, `epub`, `rtf` and OpenDocument files.

## Terms

- **Preview card**: the card at the end of a turn that shows a file the agent wrote, edited or named. Avoid: preview
  tab, attachment.
- **Preview tab**: an editor tab in italics for a file opened with one click. The name is about how the tab opens, and
  says nothing about how the file is drawn. Avoid: preview card, file preview.
- **File viewer**: the part that draws one kind of file, such as a table, a video or a 3D model. Avoid: preview tab.
- **Rendered view**: a text file drawn the way it is meant to look, such as Markdown with headings or HTML as a page.
  Avoid: preview tab.
- **Code view**: the same file as text you can edit. Avoid: raw, source mode.

"Preview tab" is already in `GLOSSARY.md` with this meaning. The other terms should be checked against it when the work
starts.

## Why

The owner asked: "Currently we have a HTML preview but I don't know how other previews look like", and wanted to know
which kinds of files should have a preview, "not only HTML or markdown file", with 3D models as the example.

During the interview the owner added that HTML and Markdown files in the editor "dont shows as they should show". The
code confirms it. The editor opens both only as text, and it refuses images, PDFs and video with "Binary file: not shown
in the editor".

## Locked decisions

### A preview shows in the thread and in an editor tab (Q2)

The owner answered in their own words: "Cards in the thread, and a full-size viewer in an editor tab for any file you
click, sounds good but in editor html or markdown files dont shows as they should show". This is option B plus the
rendered view decided in Q4.

| Option                                                | User experience | Technical correctness | Risk  | Cost |
| ----------------------------------------------------- | --------------- | --------------------- | ----- | ---- |
| A. Only cards in the thread                           | poor            | mixed                 | good  | good |
| **B. Cards, and a full-size viewer in an editor tab** | good            | good                  | mixed | good |
| C. Cards, and one large pop-up viewer                 | mixed           | mixed                 | good  | good |

- One file viewer per kind fills both the card and the tab.
- A was rejected because a click on a file in the tree would still not show the file.
- C was rejected because a pop-up cannot stay open beside the code.
- The weak point is risk. Editor tabs assume a text buffer today, so a tab that holds a file viewer affects saving,
  splits and tab restore.

### HTML and Markdown open rendered, with a Preview / Code switch (Q4)

| Option                                                                          | User experience | Technical correctness | Risk  | Cost  |
| ------------------------------------------------------------------------------- | --------------- | --------------------- | ----- | ----- |
| **A. Open rendered, with a switch, and remember the last choice per file type** | good            | good                  | mixed | good  |
| B. Open as code, with the same switch                                           | mixed           | good                  | good  | good  |
| C. Code and rendered side by side                                               | mixed           | mixed                 | mixed | mixed |

- The switch sits at the top of the tab. SVG, CSV, TSV, Mermaid and notebooks use it too.
- A link to a certain line always opens the code view.
- The rendered view shows unsaved text, so it matches what is in the code view.
- B was rejected because the owner wants these files to look as they are meant to.
- C was rejected because it halves the space for a file you only want to read. It can come later as a split.
- The weak point is risk. Someone who opens an HTML file to edit it needs one more click the first time.

### Each file type has its own size rule (Q6)

| Option                       | User experience | Technical correctness | Risk  | Cost |
| ---------------------------- | --------------- | --------------------- | ----- | ---- |
| A. Keep 20 MB for every type | poor            | mixed                 | good  | good |
| **B. A rule per type**       | good            | good                  | mixed | good |
| C. No limits                 | poor            | poor                  | poor  | poor |

- Video and audio on this computer stream with no size limit.
- Tables and databases load one page of rows at a time.
- 3D models load up to 100 MB. This number is an estimate. Test it with real models before fixing it.
- Above a limit, the viewer shows the size and an Open in default app button.
- The interview set no new number for images, PDFs, HTML, Markdown, notebooks, Mermaid files or fonts. They keep today's
  20 MB.
- A was rejected because many screen recordings and models are larger than 20 MB.
- C was rejected because one large model could freeze the window.
- The weak point is risk. The Rust preview server cannot send part of a file today, and seeking in a video depends on
  that new code.

### An HTML page asks before it uses the internet (Q7)

| Option                                                 | User experience | Technical correctness | Risk  | Cost |
| ------------------------------------------------------ | --------------- | --------------------- | ----- | ---- |
| A. Never, with Open in browser                         | mixed           | good                  | good  | good |
| **B. Blocked at first, with an Allow button per file** | good            | good                  | mixed | good |
| C. Always allowed in the editor tab                    | good            | mixed                 | poor  | good |

- A line above the page says that web content is blocked and has the Allow button.
- Allow is remembered for that file until the project is closed.
- The page stays in today's sandbox, so it cannot reach the app.
- The thread keeps its current rule: a page there has no network access.
- A was rejected because pages that use Tailwind, fonts or a chart library from a CDN would always look broken.
- C was rejected because a page nobody has looked at could send data out.
- The weak point is risk. After Allow, a harmful page could send out what it can read from the files beside it.

### The first version covers the desktop, other computers and the phone (Q9)

| Option                                                     | User experience | Technical correctness | Risk  | Cost  |
| ---------------------------------------------------------- | --------------- | --------------------- | ----- | ----- |
| A. Desktop only, for files on this computer                | mixed           | good                  | good  | good  |
| B. Desktop, plus projects on another computer              | good            | mixed                 | mixed | mixed |
| **C. Desktop, other computers and the phone, all at once** | good            | mixed                 | poor  | mixed |

- The interview recommended A, to get the viewers right before a second app copies them. The owner chose C.
- A was rejected because the phone and other computers would keep the "Binary file" message.
- B was rejected because it leaves out the phone.
- The weak point is risk, because three parts of the product change for one feature. Q10 lowers it by splitting the work
  into steps.

### The phone uses native views for some files and shared viewers for the rest (Q11)

| Option                                                                                         | User experience | Technical correctness | Risk  | Cost |
| ---------------------------------------------------------------------------------------------- | --------------- | --------------------- | ----- | ---- |
| **A. Native for images, video, audio and Markdown. Shared viewers in a web view for the rest** | good            | good                  | mixed | good |
| B. Everything in a web view                                                                    | mixed           | good                  | good  | good |
| C. Everything native                                                                           | good            | poor                  | poor  | good |

- The shared viewers are 3D, tables, notebooks, Mermaid, fonts and HTML.
- They live in their own package from the start, and they must work without the desktop app around them.
- The interview did not say how the phone draws PDFs, SVGs and SQLite databases. Decide this in the phone step.
- B was rejected because pinch to zoom and video playback feel wrong in a web view.
- C was rejected because each viewer would be written and fixed twice.
- The weak point is risk. Pulling the viewers out of the desktop app later would be hard.

### Files travel in pieces, and large ones wait for a click (Q12)

| Option                                                      | User experience | Technical correctness | Risk  | Cost |
| ----------------------------------------------------------- | --------------- | --------------------- | ----- | ---- |
| **A. In pieces, only on open, with a question above 10 MB** | good            | good                  | mixed | good |
| B. In pieces, always, with no question                      | mixed           | good                  | mixed | poor |
| C. Only files up to 4 MB, in one message                    | poor            | mixed                 | good  | good |

- This covers files from another computer and files sent to the phone.
- A file up to 10 MB loads when you open it. Above that, the app shows the size and a Load button, then progress and
  Cancel.
- The pieces wait for the agent's live messages, so the thread does not lag.
- A video from another computer loads fully before it plays in this version.
- An older phone app keeps the "Binary file" message until it is updated.
- B was rejected because it can spend a lot of mobile data by accident.
- C was rejected because it blocks most videos and models.

## Routine choices

- **Main groups (Q1).** Video and audio, 3D models, and data files. Office documents stay out because exact layout is
  hard to get right.
- **Smaller types (Q3).** Mermaid, fonts, and `ico`, `bmp`, `heic` and `tiff`. Archives stay out because people rarely
  open one in a code editor.
- **3D formats (Q5).** `glb`, `gltf`, `stl` and `obj`, drawn with three.js. The viewer may load the `bin` file and
  textures beside a `gltf` file.
- **Cards for the new types (Q8).** A still picture first: one view of the model, the first video frame or the first
  rows. A click on a model or video makes it live in the card. Open shows it at full size in a tab. The limit stays at
  six cards per turn.
- **Order of work (Q10).** One plan and several pull requests, announced when all are in. See the next section.
- **Editing (Q13).** Tables, databases and notebooks are read only: scroll, sort, search and copy cells. CSV, TSV and
  notebooks can be edited in the code view.
- **3D tools (Q14).** Rotate, zoom, move, Reset view, play for animations, a wireframe switch, a floor grid, and the size
  and triangle count. When the file changes on disk, the model reloads and the camera stays where it was.

## Order of work

1. **The editor tab.** Add a tab that holds a file viewer. Use it for the types that have a preview today, with the
   Preview / Code switch and the Allow button for HTML.
2. **The new viewers.** Build them in a shared package. Add streaming and the size rules. Add their cards to the thread.
3. **Other computers.** Send files in pieces over the encrypted connection.
4. **The phone.** Add the native views and the shared viewers. This step needs a new native package for video and audio,
   so phone users need a new store build.

## Verified facts

Checked in this repo on 2026-12-29:

- `apps/desktop/src/features/previews/constants.ts` and `preview_kind` in
  `apps/desktop/src-tauri/src/workspace/preview.rs` hold the same list of extensions. Both must change together.
- `preview.rs` stops at 20 MB (`MAX_PREVIEW_BYTES`), reads the whole file into memory and has no support for range
  requests.
- `PREVIEW_CSP` in `preview.rs` sets `connect-src 'none'`. The app's own policy in `tauri.conf.json` allows the
  `mood-preview` scheme for images and frames only. A viewer that fetches bytes needs a change there or a Rust command.
- `apps/desktop/src/features/files/text.ts` holds the "Binary file: not shown in the editor" message.
- The editor has no rendered view for Markdown or HTML.
- The phone's `file-view.tsx` shows "Binary file" for any file that is not text.
- The phone app has `react-native-webview`. It has no video, audio or 3D package.
- `packages/protocol` reads at most 1 MB of a file (`MAX_FILE_READ_BYTES`), and one frame holds at most 4 MB
  (`MAX_FRAME_BYTES`).

Checked in the public T3 Code repo (`pingdotgg/t3code`, branch `main`) on 2026-12-29:

- Its preview kinds are image, video, audio, PDF, HTML, Markdown, Mermaid, font, archive, SQLite, `docx`, `xlsx`, `pptx`,
  `odt`, `ods`, `odp`, `rtf`, `epub`, `ipynb` and text.
- It has no 3D preview. Six pull requests for one were closed without a merge: #15530, #31859, #39719, #45138, #49918 and
  #49959. A maintainer closed #31859 with "Niche file previews; large surface to maintain."

Libraries checked on npm on 2026-12-29: `three` 0.188.0 (MIT), `mermaid` 13.0.0 (MIT), `sql.js` 1.17.0 (MIT) and
`papaparse` 5.7.2 (MIT). Only three.js was chosen in the interview. The others are candidates.

## Risks

- **Editor tabs.** A tab without a text buffer can break saving, splits or tab restore. Cover these three with tests in
  step 1.
- **App size.** three.js and Mermaid are large. Load each viewer only when a file needs it.
- **`heic` and `tiff` on Windows.** The Windows web view may not draw them without a decoder. Test this before promising
  the formats there.
- **Video formats.** A `mov` or `mp4` file can hold a codec that the web view cannot play. Show Open in default app when
  playback fails.
- **Harmful files.** Models, databases and notebooks come from outside. Notebook output can hold HTML, so it needs the
  same sandbox as a page.
- **Shared connection.** A large transfer can slow the live thread if the pieces do not wait their turn.
- **Scope.** The phone comes last and depends on every earlier step.

## Deferred

No question was deferred. These ideas were left out and can come back:

- Office documents, if users ask to read them inside the app.
- Archives, `fbx`, `ply` and `3mf`, if users report the missing format.
- `step` and `stp` files, which need a separate CAD engine.
- Code and rendered view side by side.
- Editing cells in a CSV table.

## Open threads

- The 100 MB limit for 3D models needs a test with real files.

## Settled while building

- An allowed page stays online until the app closes, not until the project is closed. Nothing is stored
  ([ADR 0034](adr/0034-a-page-from-a-project-can-be-allowed-online.md)).
- SQLite files are read by Rust (`rusqlite`), not by `sql.js` in the window. The page gets 200 rows at a time, views and
  virtual tables are left out, and a question that runs over five seconds is stopped.
- `tif` and `sqlite3` open like `tiff` and `sqlite`.
- Models packed with Draco, Meshopt or KTX2 show a message. Their unpackers need WebAssembly, which the window's
  content policy does not allow.
- A picture from the web inside a Markdown file shows as a link, because the app loads nothing from the web itself.
- `csv` and `tsv` files show the first 200,000 rows of a longer file.
- The switch between Preview and Code is ⇧⌘V.
- A file from another computer comes in pieces of 256 KiB, one at a time. Two larger ones in a row could take longer on a
  weak mobile connection than the 10 seconds a send may take. Pieces do not count towards the 20 requests a second, so a
  download never blocks other requests.
- The pieces become a copy under `environment-files` in the data folder. The preview scheme serves it from
  `/@environments/<computer>/<project>/…` and fetches what a page or a model needs beside it, up to 10 MB a file.
- The phone draws a PDF in the system's web view on iPhone. On Android that view draws none, so the file opens in another
  app. SVG files and databases use the shared viewers; a database stays on its computer and sends rows by page.
- A page or a `gltf` model on the phone gets the files beside it (up to 40, 10 MB each) put into it as data, because a web
  view there has no folder to read from. It takes only pictures, styles, scripts, fonts and media, and no hidden files.
  The page runs in a sandboxed frame, and **Allow web content** is in the file's menu.
- The phone keeps its copies in the cache folder, up to 1 GB, and clears them on the next start.
- A thread in a worktree on another computer has no cards: files are asked for by project, and its worktree is in none.
