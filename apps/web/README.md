# @mood-code/web

The Mood Code website: home, download, mobile, privacy and licenses. Vite, React 19, TanStack Router file routes and
Tailwind v4, prerendered to static HTML.

The desktop app links to `/mobile`, `/privacy` and `/licenses`; keep those paths.

## Run

From the repo root:

```sh
pnpm dev:web                              # dev server on http://localhost:5180
pnpm --filter @mood-code/web build        # type-check, build and prerender to apps/web/dist
pnpm --filter @mood-code/web preview      # serve dist on http://localhost:5181
```

`build` runs a client build, an SSR build of `src/entry-server.tsx` into `dist-ssr/`, then `scripts/prerender.ts`,
which writes one HTML file per route (`index.html`, `download.html`, ...) and `404.html`, and deletes `dist-ssr/`.
The pages hydrate in the browser. Set `SITE_URL` (for example `https://mood-code.pages.dev`) when building for
production to add canonical links and the share image.

## Licenses

`src/data/licenses.json` is generated and committed. Regenerate it after changing dependencies:

```sh
pnpm --filter @mood-code/web run licenses
```

It reads `pnpm licenses list --json --prod` for `apps/desktop` and `apps/web`, and `cargo metadata` for
`apps/desktop/src-tauri` (dev-dependencies left out), so it needs pnpm and cargo but no extra tools.

## Deploy to Cloudflare Pages

- Build command: `pnpm --filter @mood-code/web build`
- Build output directory: `apps/web/dist`
- Root directory: the repo root, so the workspace lockfile is used.
- Environment: `NODE_VERSION=24`, and `SITE_URL` once the domain is known.

Pages serves `download.html` at `/download` and `404.html` for unknown paths, so no `_redirects` file is needed.
