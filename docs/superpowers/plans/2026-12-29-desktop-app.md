# Desktop Annotation App Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Windows desktop app where each annotator imports many transition graphs, checks them against the live site in a built-in browser, records corrected paths, and exports results that can be combined.

**Architecture:** Electron. `src/core` holds pure logic (no Electron, no DOM). `src/main` owns files, windows and the website view, and is the only process that touches disk. `src/renderer` is the app's UI, talking to main through one typed preload bridge. `src/site` is the preload running in the website view (record, locate, guard).

**Tech Stack:** TypeScript (strict), Electron 45, esbuild, plain DOM (no UI framework), cytoscape for the graph, vitest for `core`, @playwright/test `_electron` for the app, electron-builder for the Windows zip.

**Spec:** `docs/design/2026-12-29-desktop-app-design.md`

## Global Constraints

- Before any npm or test command: `source scripts/dev-env.sh` (Node 26 and virtual display :97).
- No server and no network calls by the app itself; only the website view loads websites. Everything is stored locally. Tests never contact real websites, only `tests/site`.
- Website content is untrusted. App window and website view both: `contextIsolation: true`, `sandbox: true`, `nodeIntegration: false`. The website view loads only http/https, uses the separate session `persist:site-<siteId>`, denies permission requests, cancels downloads, and opens new-tab links in the same view. IPC handlers check which webContents sent the message. Site text is inserted with `textContent`, never `innerHTML`.
- The app never saves text typed into website fields and never reads password values.
- `--no-sandbox` is used only when launching Electron in tests on Linux, never in the shipped app.
- Data folder: `app.getPath('userData')`, replaced by env `TDA_DATA_DIR` when set. Files are written to a temporary name, then renamed.
- UI wording is plain English. Questions exactly: `Source exists?`, `Destination exists?`, `Action(s) correct?`. Answers exactly: `Yes`, `No`, `Can't check`.
- Never change or overwrite an imported graph's transitions.
- Tests finish quickly: unit suite under 10 s, e2e suite about a minute; Playwright runs test files in parallel (4 workers), each with its own data folder and site port 0. No fixed sleeps; wait for conditions.
- Commits end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`. Do not push.

## Review Focus

- A folder with hundreds of files, some huge, broken, empty, or with a UTF-8 BOM: every file gets a row and a reason, the app stays usable. (Task 1, 2)
- The app or computer is closed mid-annotation, or a data file is damaged: no saved answer is lost, and one bad file does not stop the app from starting. (Task 1)
- A site that is down, slow, or redirects to login: the annotator sees which, and nothing is answered for them. (Task 3)
- Clicking a link while recording: the step is kept although the page is already leaving. (Task 4)
- Two people's results with the same name but different content, or the same content under different names: matched by fingerprint only. (Task 6)

## Shared types (`src/core/types.ts`, created in Task 1, used everywhere)

```ts
export type ScreenExists = 'yes' | 'error_page' | 'redirect' | 'cannot_access';
export type Granularity = 'correct' | 'too_broad' | 'too_narrow';
export type Ync = 'yes' | 'no' | 'cannot_verify';
export type Reason = 'wrong_step' | 'missing_step' | 'unneeded_step' | 'bad_label' | 'no_path';
export type GraphStatus = 'todo' | 'in_progress' | 'done' | 'skipped';
export interface Transition { role: string; origin: string; destination: string; relation: string; label: string;
  provenance: string; paths: string[][]; evidence: string[]; cause: string; [extra: string]: unknown }
export interface Step { label: string; kind: 'click' | 'hover' | 'fill' | 'submit'; role: string; selector: string;
  visibleText: string; url: string }          // url = page the step was done on; fill never carries the typed text
export interface ScreenAnswer { exists?: ScreenExists; granularity?: Granularity; note: string }
export interface TransitionAnswer { actions?: Ync; reasons: Reason[]; note: string; correctedPath: Step[]; updatedAt: string }
export interface Site { id: string; name: string; baseUrl: string; examples: Record<string, string>;
  startStates: { name: string; startUrl: string; steps: Step[] }[] }
export interface Graph { fingerprint: string; name: string; siteId: string; importedAt: string; transitions: Transition[];
  status: GraphStatus; skipReason: string; hidden: boolean;
  screens: Record<string, ScreenAnswer>; answers: Record<number, TransitionAnswer> }   // answers keyed by transition index
```

---

### Task 1: Project setup and core logic

**Files:** create `package.json`, `tsconfig.json`, `build.mjs` (esbuild bundles into `out/`), `vitest.config.ts`, `src/core/{types,validate,patterns,importPlan,answers,store}.ts`, `tests/core/*.test.ts`. `store.ts` may use `node:fs`; the others are pure.

**Produces:**
```ts
// validate.ts
parseDiagram(text: string): { ok: true; transitions: Transition[] } | { ok: false; error: string }
fingerprint(transitions: Transition[]): string            // sha256 hex of JSON with sorted object keys
// patterns.ts
isPattern(p: string): boolean
matches(pattern: string, url: string): boolean
resolveUrl(site: Site, screen: string): string | null     // null: pattern without a remembered example
// importPlan.ts
interface ImportFile { relPath: string; text: string | null; readError?: string }
type ImportResult = 'new' | 'already_in_list' | 'restore_hidden' | 'name_clash' | 'invalid'
interface ImportRow { relPath: string; name: string; siteName: string; baseUrl: string; count: number;
  result: ImportResult; message: string; selected: boolean; fingerprint: string; transitions: Transition[] }
planImport(files: ImportFile[], sites: Site[], graphs: Graph[]): ImportRow[]
isIgnored(relPath: string): boolean                        // *.gold.json, *.gold.rejected.json, *.gold.meta.json, non-.json
// answers.ts
screenToYnc(a?: ScreenAnswer): Ync | undefined             // yes->yes; error_page, redirect->no; cannot_access->cannot_verify
actionsAsked(g: Graph, i: number): boolean                 // both screens 'yes'
verdict(g: Graph, i: number): 'correct' | 'wrong' | 'cannot_verify' | undefined
progress(g: Graph): { done: number; total: number }        // done = transitions with a verdict
firstUnanswered(g: Graph): number | null
suggestScreens(g: Graph, others: Graph[]): Record<string, { answer: ScreenAnswer; from: string }>  // same siteId, unanswered here
// store.ts
class Store { constructor(dir: string); load(): { annotator: string; sites: Site[]; graphs: Graph[]; damaged: string[] };
  setAnnotator(name: string): void; saveSite(s: Site): void; saveGraph(g: Graph): void }
```

Rules the tests pin:
- `parseDiagram`: an array of at least one item; accept BOM; `paths` optional (becomes `[]`); every other field of `Transition` required and a string (`evidence` an array of strings); `origin`/`destination` start with `/` and differ; `relation` one of `ボタンクリック`, `正常系入力`, `ホバー`; extra fields kept. Errors name the item: `item 0: origin is missing`.
- `matches`: `{x}` matches one or more characters other than `/ ? & #`; a pattern without `?` also matches the path with any query. `/a.html?id={id}` matches `/a.html?id=4`, not `/a.html` nor `/a.html?id=`. `/a.html` matches `/a.html?x=1`. The URL may be absolute; its host is ignored.
- `verdict` (rubric v3.1): `correct` when all three are yes; `wrong` when any is no; `cannot_verify` when all needed answers are given and none is no; `undefined` while incomplete. Actions are needed only when both screens are `yes`.
- `progress`/`firstUnanswered` use `verdict`.
- `planImport`: name = file name without `.json`; same fingerprint as a graph in the list → `already_in_list` (hidden one → `restore_hidden`); same name but other fingerprint → `name_clash`, with a suggested free name (`swaglabs-2`) and not selected; the same rules hold between files in one import (second identical file → `already_in_list`); `siteName`/`baseUrl` from the known site whose name is the longest prefix of the file name ending at the end, `-`, `_` or `.`, else siteName = file name and baseUrl empty.
- `Store`: one file per graph `graphs/<fingerprint>.json`, `sites.json`, `settings.json`; a damaged file is reported in `damaged` with its file name, left on disk, and the rest loads; temp-file + rename; keeps one previous version `<file>.bak` and loads it when the main file is damaged.

- [ ] Write tests for each rule above; run `npm test`, see them fail.
- [ ] Implement; `npm test` passes and `npm run typecheck` is clean.
- [ ] Commit.

### Task 2: App window, My graphs, folder import

**Files:** create `src/main/{main,appIpc,files}.ts`, `src/preload/app.ts`, `src/shared/api.ts` (the typed bridge, `window.api`), `src/renderer/{index.html,styles.css,main.ts,dom.ts}`, `src/renderer/pages/{welcome,graphs,importPreview}.ts`, `tests/e2e/{helpers.ts,graphs.spec.ts}`, `playwright.config.ts`, `tests/fixtures/graphs/`.

**Consumes:** Task 1. **Produces:** `window.api` with `getState()`, `setAnnotator(name)`, `chooseFolder()`, `chooseFiles()` → `ImportRow[]`, `importRows(rows)` → per-row result, `updateGraph(fingerprint, patch: Partial<Pick<Graph,'status'|'skipReason'|'hidden'|'name'>>)`, `updateSite(site)`, `openGraph(fingerprint)`; e2e helper `launchApp({ dataDir?, folder? })`. Tests bypass the system file dialog with env `TDA_TEST_DIALOG_PATHS` (JSON array), honoured only when `!app.isPackaged`.

Behaviour: spec section 4 as drawn. First start asks for the name. Import preview has editable name, site and address per row; typing an address for one row fills the other rows of the same site; rows without a valid http(s) address or with a clashing name cannot be imported and say why. Sites with the same address are one site. Files over 20 MB are listed as `invalid` with the reason. Reading files is asynchronous. Damaged data files are listed in a banner. Graph list: grouped by site, progress bar, search, filter (all, to do, in progress, done, skipped, removed), multi-select with Mark done, Skip for now (reason optional), Remove from my list, and Restore for removed ones. "in progress" is set on the first answer.

- [ ] E2e tests: first-start name is remembered after restart; import a folder with new, invalid, gold, nested and clashing files, and check each row's message; imported graphs appear grouped by site; importing again shows "already in my list"; skip with a reason, remove, restore; a damaged file still lets the app start with the banner.
- [ ] Implement; `npm run e2e`, `npm test`, `npm run typecheck` pass. Take a screenshot of each page into the report folder and look at it: nothing cut off or overlapping at 1280x800.
- [ ] Commit.

### Task 3: Annotation page with the built-in browser

**Files:** create `src/main/{siteView,siteIpc}.ts`, `src/renderer/pages/annotate.ts`, `src/renderer/annotate/{graphView,transitionList,answerCard,browserBar}.ts`, `tests/site/server.ts` (small shop: login, inventory, item?id=, cart with badge, checkout, menu whose links appear after opening it, a page redirecting to login, a 404 page, a slow page, a `target=_blank` link, a delete button, an icon-only button with `aria-label`), `tests/e2e/annotate.spec.ts`.

**Consumes:** Tasks 1, 2. **Produces:** `window.api.answerScreen(fp, screen, answer)`, `answerTransition(fp, i, answer)`, `browser.{open(url), back(), forward(), reload(), resetSite(siteId), setBounds(rect)}`, event `browser.onState({ url, title, loading, error?, loginRedirect })`; class `SiteView` in main with `webContents`, `open(url): Promise<void>`.

Behaviour: spec section 5. Two columns with a draggable divider (position remembered). Selecting a transition opens its source. Screen answers are stored once per graph and shown in every transition that uses the screen; changing one changes all. Source/destination buttons are `Yes`, `No`, `Can't check`; `No` asks which (`Error page` or `Goes to another page`); `Yes` shows the granularity choice `Right unit?` with `Correct`, `Too broad`, `Too narrow`. `Action(s) correct?` is enabled only when both exist; `No` shows the reason buttons and note. Suggested screen answers from other graphs of the site show "from <name>" and count only after Confirm or Confirm all. For a pattern without an example, Open says so and offers "Use this page" when the current page matches. `loginRedirect` is true when the page that finished loading has a password field and its path differs from the requested one: a banner says the session may have expired; no answer is filled in. Load failures show the reason and a Retry button. Graph: cytoscape, current screen with neighbours, switch for full graph, arrows coloured by verdict, clicking selects. Help opens the bundled rubric text (`src/renderer/rubric.md`, copied from `../td-annotation-tool/docs/rubric.md`).
Shortcuts, also while the website has focus (`before-input-event`): Ctrl+1/2/3 source Yes/No/Can't check, Ctrl+4/5/6 destination, Ctrl+7/8/9 actions, Ctrl+Enter next unanswered, Ctrl+Shift+Enter next graph. A Shortcuts list is visible in Help.

- [ ] E2e tests: answering a screen fills every transition using it; full annotation of a small graph gives the expected verdicts and survives restart; suggestion needs confirming; login redirect banner; site down shows error and Retry; new-tab link stays in the view; shortcut works with website focus; the page's JavaScript cannot see `require`, `process` or `window.api`; a `file://` navigation is refused.
- [ ] Implement; all suites pass; look at screenshots as in Task 2, including the 120-transition fixture.
- [ ] Commit.

### Task 4: Recording paths

**Files:** create `src/site/{preload,describe,recorder,guard}.ts`, `src/main/recording.ts`, `src/renderer/annotate/recordBar.ts`, `tests/e2e/record.spec.ts`.

**Consumes:** `SiteView`, `Step`, `matches`. **Produces:** `window.api.recording.{start(fp, i), stop(), addHover()}`, event `recording.onChange({ active, steps, warnings, reached })`; `describe(el): { role, name, visibleText, selector }` in `src/site/describe.ts`; `needsName(step): boolean` in `src/core/answers.ts`.

Behaviour: spec section 6 "Record". Start opens the source page first. Capture-phase click listener records the nearest interactive element (link, button, input button, `[role]`, `[onclick]`, `summary`, `label`; else the clicked element). Typing in a field records one `fill` step per field, labelled by the field's name, never its value. Submit by Enter records `submit`; submit by a clicked button records only the click. Ctrl+H records a hover for the element under the pointer. The step is sent before the page unloads. Label = visible text; `needsName` is true for an empty label or one that is only digits/punctuation, and saving is blocked until each such step has a name. Address bar, Back, Forward and Reload during recording add a warning. `reached` is true when a page matching the destination loads after at least one step. Steps can be deleted and renamed. Save writes `correctedPath` only; it never changes `actions` or the graph's paths. Discard asks first.
Guard (always on, not only while recording): clicking an element whose name matches delete, remove account, buy, purchase, pay, place order, send, log out, sign out, 削除, 購入, 注文, 送信, ログアウト asks for confirmation; refusing cancels the click and records nothing. In-cart "Remove" and "Add to cart" are not guarded. Tests answer the dialog through env `TDA_TEST_CONFIRM` (`yes`/`no`), honoured only when `!app.isPackaged`.

- [ ] E2e tests: menu → link path recorded in order and `reached`; click that navigates at once is kept; login form gives fill/fill/click with neither value anywhere in the data folder; icon button uses its accessible name as a suggestion but asks for confirmation of the name; badge "2" needs a name; address-bar warning; hover step; delete, rename, save, restart, still there and `actions` unchanged; guard refused and accepted.
- [ ] Implement; all suites pass; screenshots checked.
- [ ] Commit.

### Task 5: Replay and starting states

**Files:** create `src/site/locate.ts`, `src/main/replay.ts`, `src/renderer/annotate/{replayPanel,startStates}.ts`, `tests/e2e/replay.spec.ts`.

**Consumes:** Task 4. **Produces:** `window.api.replay.{runPath(fp, i, pathIndex), runCorrected(fp, i), runStartState(siteId, name), stop()}`, event `replay.onProgress({ step, total, outcome: 'done' | 'not_found' | 'several' | 'stopped' | 'needs_input', message, reached })`; `window.api.startStates.{record(siteId), save(name), remove(siteId, name)}`.

Behaviour: spec sections 6 "Replay" and 7. Opens the source, then for each step locates the element among visible ones, highlights it (outline drawn in the page and removed afterwards), and clicks with `webContents.sendInputEvent`. Location order: recorded selector if its text still matches; exact accessible name; exact visible text; the last two ignoring case and spacing. Waits up to 5 s for an element. Several matches: uses the first and says how many. Not found: stops and says `Step 2: "Lazy Load" not found`. A `fill` step or an empty path stops with `needs_input` and hands over to the annotator. The guard applies to replay clicks. Replay never answers a question. The replayed path is not recorded. Starting states: recorded from the site's home page like a path, saved per site, run from a menu next to Log in; Reset clears the site's session after asking. **Log in** opens the site's home page and the annotator signs in by hand.

- [ ] E2e tests: diagram path through the menu reaches the destination; missing step reported with its number; same name twice reports the count; recorded path with an icon replays after restart; guard during replay; start state puts two items in the cart and a cart path then replays; Stop ends a replay; answers unchanged by replay.
- [ ] Implement; all suites pass; screenshots checked.
- [ ] Commit.

### Task 6: Export and combine results

**Files:** create `src/core/{results,scores}.ts`, `src/renderer/pages/combine.ts`, `tests/core/{results,scores}.test.ts`, `tests/e2e/results.spec.ts`; modify the graphs page and app IPC.

**Produces:**
```ts
exportResults(annotator: string, graphs: Graph[], sites: Site[], now: string): ResultsFile   // { format: 'td-results', version: 1, ... }
combine(files: { fileName: string; text: string }[]): { rows: AnswerRow[]; scores: GraphScore[]; problems: string[] }
toCsv(rows: AnswerRow[]): string
```
Rules: spec section 8. Site entries in the export hold only name and base address. CSV columns: `graph, fingerprint, annotator, kind, item, origin, destination, exists, granularity, origin_exists, destination_exists, actions_correct, verdict, reasons, note, corrected_path, updated_at` (`kind` = `screen` or `transition`; UTF-8 with BOM so Excel shows Japanese; cells starting with `= + - @` are prefixed with `'`). Scores per graph: per annotator transition precision = correct ÷ (correct + wrong), screen precision, precision per question, number of `cannot_verify` and unanswered; per annotator pair raw agreement and Cohen's kappa on the verdict over items both answered (kappa is shown as "n/a" when both used one same answer throughout). Graphs match by fingerprint only; differing names are listed as a problem line, not merged by name. The same annotator name in two files for one graph: the newer `updatedAt` per item wins, and a problem line says so. Broken or foreign files give a problem line and do not stop the rest. Skipped and hidden graphs are exported only when selected.

- [ ] Unit tests for every rule; e2e: export from two data folders, combine, check the numbers on the page and the CSV file.
- [ ] Implement; all suites pass; screenshots checked.
- [ ] Commit.

### Task 7: Windows package and user guide

**Files:** modify `package.json` (electron-builder: win x64 `zip`, `asar`, only `out/` and runtime dependencies packed), `README.md`; create `docs/user-guide.md`, `docs/development.md`, `build/icon.png`.

- [ ] `npm run dist:win` builds `dist/td-annotation-app-<version>-win-x64.zip` on Linux without Wine. Check the archive: contains the `.exe`, no tests, no source, no `TDA_` data; list its size in the report.
- [ ] A script `tests/package-check.mjs` launches the *Linux* unpacked build of the same config (`--linux dir`) and confirms the My graphs page opens and test-only env variables are ignored.
- [ ] User guide: unzip and run (with the SmartScreen "More info → Run anyway" step), import a folder, annotate, record, replay, export, combine, shortcuts, where data is stored and how to back it up. State plainly that the Windows build was not started on Windows by us.
- [ ] Commit.
