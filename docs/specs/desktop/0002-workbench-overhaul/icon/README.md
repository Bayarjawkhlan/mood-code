# App icon

The "MD" mark: an M and a D whose bowl holds the two o's of "Mood", on a dark macOS tile (1024 canvas, 824 body).

- `mark-a.svg`: bold M and D side by side, two interlocking blue rings in the D's counter.
- `mark-b.svg`: M and D share one stem; the D is a solid blue bowl with the oo cut out as overlapping rings. **In use**:
  it keeps the strongest silhouette at 16 and 32 px.
- `mark-c.svg`: one continuous single-weight line (M flows into the D), blue rings inside.

`app-icon.svg` is a copy of the variant in use and `app-icon.png` its 1024 render; `src-tauri/icons/*` is generated
from the PNG. To switch, from the repo root (swap `mark-b` for the variant you want):

```sh
(cd docs/specs/desktop/0002-workbench-overhaul/icon && cp mark-b.svg app-icon.svg && rsvg-convert -w 1024 -h 1024 app-icon.svg -o app-icon.png) && pnpm tauri icon docs/specs/desktop/0002-workbench-overhaul/icon/app-icon.png && rm -r src-tauri/icons/android src-tauri/icons/ios src-tauri/icons/64x64.png
```

`pnpm tauri icon` also writes Android, iOS and 64x64 icons; the last command removes them because the app ships only
on desktop.
