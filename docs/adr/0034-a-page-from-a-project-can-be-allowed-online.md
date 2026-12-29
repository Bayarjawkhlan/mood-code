# 0034. A page from a project can be allowed online, one file at a time

- Date: 2026-12-29
- Status: Accepted

## Context

An HTML file opens as a page in an editor tab. Agents often write pages that load a library or a font from the web, and
without them such a page looks broken. The page may also be hostile: its text comes from an agent or from a cloned
repository, and it sits next to the project's other files.

WebKit ignores a page's content policy for preconnect, DNS prefetch and WebRTC. That is why ADR 0025 put a content rule
list on macOS that blocks every web request from every frame. That list also stopped an allowed page.

## Decision

- A page starts without the internet. **Allow** in its bar opens it for that file until the app closes. Nothing is
  stored, so an allowed page never comes back online on its own.
- Rust gives out a random token for the file. The page is loaded again with `net=<token>` in its address. Rust serves
  the policy with `https:` and `wss:` only for a token it gave out, and answers 404 for any other token and any other
  kind of file.
- The rule list has one exception: requests to `https` and `wss` from a frame whose address is a `mood-preview:` page
  with that token. Every other frame keeps the full block, plugin tools included. When WebKit refuses the list with the
  exception, the app uses the list without it, and Allow then has no effect.
- An allowed page still cannot read the project's files by script: `connect-src` leaves out `mood-preview:`. Without
  that, a page could send the source code away. Only scripts and fonts are served for every origin, so a page cannot
  read the text of a style or the pixels of a picture either.
- On the phone a page has no folder: the files it names are put into it as data, so an allowed page can read them. Only
  pictures, styles, scripts, fonts and media are put in, and never a hidden file or one in a hidden folder. The page runs
  in a sandboxed frame inside a page of ours, whose policy also stops it from leaving for another address.
- Pages inside a thread get no Allow. They stay offline, as before.

## Consequences

- An allowed page can send away what is typed into it and what it holds itself. It can load pictures, styles and scripts
  that lie beside it, but it cannot read their text. A script file it loads does run in it, so the page sees what that
  script defines.
- An allowed page can preconnect to any host. That tells the host the address of the computer and nothing more.
- Rules for frames are in one place, `user_plugins/lockdown.rs`. A new kind of frame has to be checked against them.

## Alternatives

- Always online, as in a browser: a page in a cloned repository could call home as soon as it is opened.
- Never online, with Open in browser: safe, but the page in the tab stays broken, which was the complaint.
- An answer stored for each project: fewer clicks, but a page an agent writes later would be online without a question.
