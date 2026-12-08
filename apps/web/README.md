# @mood-code/web

The Mood Code website. How it is built and deployed: [docs/knowledge/architecture.md](docs/knowledge/architecture.md).

## Run

From the repo root:

```sh
pnpm dev:web                              # dev server on http://localhost:5180
pnpm --filter @mood-code/web build        # type-check, build and prerender to apps/web/dist
pnpm --filter @mood-code/web preview      # serve dist on http://localhost:5181
```
