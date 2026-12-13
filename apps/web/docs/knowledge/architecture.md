# Web architecture

Vite, React 19, TanStack Router file routes and Tailwind v4. The build prerenders every page to static HTML, so there
is no server; the pages hydrate in the browser.

## Routes

| Path        | File                       | Shows                                         |
| ----------- | -------------------------- | --------------------------------------------- |
| `/`         | `src/routes/index.tsx`     | Home                                          |
| `/download` | `src/routes/download.tsx`  | The latest release's installers               |
| `/mobile`   | `src/routes/mobile.tsx`    | The phone app                                 |
| `/privacy`  | `src/routes/privacy.tsx`   | Privacy policy                                |
| `/licenses` | `src/routes/licenses.tsx`  | Open source packages the app is built from    |

`src/routes/__root.tsx` is the layout (header, footer, 404). `src/lib/site.ts` holds `NAV` and `PAGES` (each page's
title and description). The prerender builds its route list from `NAV`, so a new page needs a route file and an entry
in both.

The download page and the home page's Download for macOS button fetch GitHub's latest release in the browser, one request per page
(`src/lib/use-latest-release.ts`); `src/lib/releases.ts` matches the asset names that the release workflow produces
(see the desktop's [release doc](../../../desktop/docs/knowledge/release.md)).

## Prerender

`build` runs four steps: a type check, a client build, an SSR build of `src/entry-server.tsx` into `dist-ssr/`, then
`scripts/prerender.ts`. The script renders each route into the client build's `index.html`, writes one HTML file per
route (`index.html`, `download.html`, …) and `404.html`, and deletes `dist-ssr/`. It fails when a route renders as not
found.

Hydration is easy to break: `src/main.tsx` loads the route's lazy chunk before hydrating, and the prerender moves
React's image preload hints out of `#root` into the head. It also preloads the IBM Plex Sans 400 and 600 files, which
keeps the home page's first paint fast.

## Screenshots

Every product picture on the site is a shot id from `scripts/shots/shots.json`: the page it sits on, the device, its
display width and what the app shows in it. `src/components/screenshot.tsx` renders a shot as an AVIF and WebP
`<picture>` from the files `src/data/shot-manifest.json` lists; a shot with no entry fails the build. Desktop shots get
the window's border and shadow from CSS, phone shots sit in a CSS iPhone frame. The capture steps (a demo profile from `pnpm shots:seed`, never real data) and
`pnpm shots:encode` are in [scripts/shots/README.md](../../scripts/shots/README.md).

## `SITE_URL`

Set `SITE_URL` (for example `https://mood-code.pages.dev`) when building for production. It adds canonical links and
the share image; without it, pages skip both.

## Licenses

`src/data/licenses.json` is generated and committed. Regenerate it after changing dependencies:

```sh
pnpm --filter @mood-code/web run licenses
```

`scripts/licenses.ts` reads `pnpm licenses list --json --prod` for `apps/desktop` and `apps/web`, and `cargo metadata`
for `apps/desktop/src-tauri` (dev-dependencies left out), so it needs pnpm and cargo but no extra tools. It also lists
the projects whose JSON Schemas the desktop app bundles, from `apps/desktop/src-tauri/src/plugins/schemas/sources.json`,
and the tools its language plugins download or install, from `apps/desktop/src-tauri/src/plugins/tool-licenses.json`.
The phone app's packages are not in this list.

## Deploy to Cloudflare Pages

- Build command: `pnpm --filter @mood-code/web build`
- Build output directory: `apps/web/dist`
- Root directory: the repo root, so the workspace lockfile is used.
- Environment: `NODE_VERSION=24`, and `SITE_URL` once the domain is known.

Pages serves `download.html` at `/download` and `404.html` for unknown paths, so no `_redirects` file is needed.
