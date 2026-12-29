# Development

TypeScript and Electron. The design is in [design/2026-12-29-desktop-app-design.md](design/2026-12-29-desktop-app-design.md).

## Set up

**Linux development server** (no root needed). Node 26 is expected in `~/.local/opt/node-v26.15.1-linux-x64`
and Xvfb in `~/.local/opt/xvfb` (see `scripts/dev-env.sh`).

```bash
source scripts/dev-env.sh   # before every npm command: Node and a virtual display (:97)
npm run setup               # packages and the Electron program
npm start
```

**Windows** (not tried yet). Install Node 26, then `npm run setup` and `npm start`.

## Scripts

| Command | What it does |
|---|---|
| `npm start` | Builds and starts the app |
| `npm run build` | Bundles `src/` into `out/`, with source maps (`node build.mjs --release` leaves them out) |
| `npm run typecheck` | TypeScript, no output files |
| `npm test` | Unit tests (vitest), `tests/core` |
| `npm run e2e` | Builds, then tests the app with Playwright, `tests/e2e` |
| `npm run dist:win` | `dist/td-annotation-app-<version>-win-x64.zip`; works on Linux without Wine |
| `npm run check:package` | Builds the Linux unpacked app and checks it and the zip (run `dist:win` first). Linux only |
| `npm run release` | All of the checks and both builds, in one command. Linux only |

## Tests

- Tests never contact real websites. `tests/site/server.ts` is a small shop with a login and a cart.
- On Linux each Playwright worker starts its own virtual display. Use at most 4 workers on the shared server.
- `TDA_DATA_DIR` moves the data folder; it works in the released app too.
  `TDA_TEST_DIALOG_PATHS` and `TDA_TEST_CONFIRM` answer the system dialogs in tests, and only when the app is not packaged.
- `tests/package-check.mjs` checks: the zip's contents, the switched-off fuses, that My graphs opens, that a copy in
  another folder finds the same data, and that the test variables are ignored. Playwright cannot start a packaged app,
  so it connects over the remote debugging port.

## Structure

- `src/core`: the logic (import, storage, answers, scores). No Electron, no DOM.
- `src/main`: the only process that touches disk; windows, website view, recording, replay.
- `src/preload`: the one typed bridge for the app's page.
- `src/renderer`: the app's page (plain DOM, cytoscape for the graph). `rubric.md` is what Help shows.
- `src/site`: the preload inside websites (record, find elements, ask before risky clicks).
- `src/shared`: types and shortcuts used on both sides.
- `build.mjs`: esbuild. All libraries are bundled, so the package holds no `node_modules`.
- `build/icon.png`: the program's icon. The packaging settings are under `build` in `package.json`.

## Release

1. Set `version` in `package.json`, then `npm install` to update the lock file. Update the version in the user guide.
2. `npm run release`.
3. Commit and tag.
4. Give annotators the zip from `dist/` and [user-guide.md](user-guide.md) with its `images/` folder.

About the package:

- The program is `TD Annotation.exe`. The data folder is `%APPDATA%\TD Annotation`; it comes from `productName`,
  so **do not change `productName`**, or annotators lose sight of their data.
- It is not signed, and there is no installer (NSIS needs Wine or a Windows machine).
- Electron's run-as-node, `NODE_OPTIONS` and `--inspect` are switched off, and it loads the app only from `app.asar`.
- Languages kept: `en-US`, `ja`.
