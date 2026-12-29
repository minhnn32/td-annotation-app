# Desktop annotation app: design

Status: **approved 2026-12-29**, with these decisions: Electron; Windows first; no admins, everyone imports and manages
their own graphs and results are combined later; recording a corrected path is optional. Items marked *(my call)* were
filled in by the designer and can still be changed.

## 1. Why

Annotators find the web tool too slow, most of all when checking transitions by hand. They switch between the tool,
a browser tab and the path text for every row, and answer "does this page exist?" again and again: the Swag Labs
diagram from Qwen has 32 transitions but only 8 screens, so the question comes up 64 times, plus the Screens tab.
Each annotator also has several diagrams to do, and in the web tool an admin must import and assign them one at a time.

## 2. Goals and limits

Requested:

- Read transition graphs, and import many at once from a folder.
- Let each annotator manage their own list of graphs.
- Two columns: graph and transitions on the left, a browser on the right.
- Open a transition's source or destination, and browse freely, inside the app.
- Record a path of interactions with an on/off button, to correct a wrong path.
- Check screens as part of checking transitions, not in a separate tab.

Not included:

- Finding transitions the diagram missed. The rubric only judges what is in the diagram.
- Showing the agent annotator's or other people's answers.
- A server. The app works alone; the existing web tool and its answers are not touched.
- A Mac version for now (nothing in the design prevents one).

## 3. Ways to build it

| Option | For | Against |
|---|---|---|
| **Electron** (chosen) | Same Chromium engine on Windows and Mac, so recording and replay behave the same | Large download (100 MB or more) |
| Tauri | Small download | A different browser engine per system; recording must work on both |
| Chrome extension | Quickest, no installer | A side panel, not a standalone app |

## 4. My graphs (first page)

```
 My graphs                       [Import folder] [Import files]   Filter: [all v] [search]
 ------------------------------------------------------------------------------------------
 v swaglabs   http://...:20001                                              login saved
     swaglabs                   32 transitions   ########..  26/32   in progress   [Open]
     swaglabs-haiku-5.5         10 transitions   ##########  10/10   done          [Open]
 v linkding   http://...:20003                                              no login yet
     linkding                  240 transitions   ..........   0/240  skipped       [Open]
 ------------------------------------------------------------------------------------------
 [ ] select several:  [Mark done] [Skip for now] [Remove from my list]
```

- Graphs are grouped by website. Graphs of one site share its address, login, starting states and example pages.
- **Open** goes to the first unanswered transition. "Next graph" moves on without returning to this page.
- **Skip for now** takes an optional reason (too long, site down) and leaves the graph out of the annotator's to-do count.
- **Remove from my list** hides the graph and keeps its answers, so it can be restored.
- **Export results** and **Combine results**: see section 8.

### Importing a folder

1. Choose a folder (subfolders included) or several files. `*.gold.json`, `*.gold.rejected.json` and
   `*.gold.meta.json` files are ignored.
2. A preview lists every file before anything is saved:

```
 File                         Name                 Site       Address              Items  Result
 [x] swaglabs.json            swaglabs             swaglabs   http://...:20001        32  already in my list
 [x] wagtail-haiku-5.5.json   wagtail-haiku-5.5    wagtail    http://...:20007       120  new
 [x] shop.json                shop                 shop       [type address]          18  address needed
 [ ] swaglabs.json (v2/)      swaglabs             swaglabs   http://...:20001        35  same name, different content: rename
 [ ] notes.json               -                    -          -                        -  not a diagram: item 0 has no origin
```

3. Import the ticked rows. A bad file never blocks the others, and a summary says what happened to each.

Rules:

- **Address:** diagram files do not contain one. The app suggests it from a known site whose name starts the file name,
  otherwise the annotator types it once per site.
- **Name:** the file name without `.json`; it can be edited in the preview.
- **Same graph:** files are compared by content (a fingerprint). Importing the same content again adds nothing, and results
  from different people are matched by it, even if they named the file differently.
- **Never overwrite:** the same name with different content must be renamed.

## 5. Annotating

```
+ swaglabs v   12/32 done ---------+ < > R  /cart.html     [Log in] [Reset] -+
| GRAPH (current screen + links)   |                                         |
|   [inventory]->[CART]->[checkout]|                                         |
+----------------------------------+                                         |
| TRANSITIONS, grouped by source   |              live website               |
|  /cart.html                      |                                         |
|   v -> /checkout-step-one.html   |                                         |
|   * -> /inventory.html           |                                         |
+----------------------------------+                                         |
| Source  /cart.html  [Open] Y N ? |                                         |
| Dest.   /inventory  [Open] Y N ? |                                         |
| Path 1  Open Menu > All Items    |                                         |
|         [Replay]                 +-----------------------------------------+
| Actions correct?           Y N ? | REC  1 Open Menu  2 All Items   [Stop]  |
| Note ____________     [Next]     | reached the destination                 |
+----------------------------------+-----------------------------------------+
```

- **Graph:** shows the current screen and its neighbours; a switch shows everything. Clicking an arrow selects that
  transition. Colours show correct, wrong, cannot verify and unanswered.
- **Selecting a transition** opens its source page.
- **Screens are answered once per graph.** The answer fills in the source/destination question of every transition using
  that screen, and can be changed. The full screen answers are kept, and map to the transition questions like this:

  | Screen answer | Source/destination exists |
  |---|---|
  | `yes` | yes |
  | `error_page`, `redirect` | no |
  | `cannot_access` | cannot verify |

  "Is this the right unit?" (granularity) is asked at the same moment.
- **Same site, another graph:** the annotator's own earlier screen answers are suggested, marked "from swaglabs", and
  count only once confirmed. A "confirm all" button is offered. *(my call)*
- **Patterns** such as `/inventory-item.html?id={id}` open the annotator's remembered example page. The first time, the
  app uses the page they are on when it matches.
- **Reasons for "no"** on actions: wrong step, missing step, unneeded step, bad label, no path. *(my call)*
- **Keyboard shortcuts** use Ctrl/Cmd so they also work while the website has the focus.

## 6. Recording and replay

**Record.** Recording starts on the source page. Each click and form submit becomes a step. A hover that opens
something is added with a key (Ctrl+H, element under the pointer), because not every mouse movement matters. The app reports when the destination is reached. Steps can be deleted or renamed before saving.

- The label is the element's visible text. If there is none, or it is only a number, the app asks for a name a user
  would recognise (rubric v3.1: "Cart", not "2" or "Cart, empty").
- Next to each label the app keeps the element's role, selector and page address, so the path can be replayed.
- Text typed into fields is not saved, only that the field was filled in. Passwords are never read.
- Typing an address or using Back during recording is flagged, because a path must consist of actions on the page.
- Links that open a new tab open in the same browser column.

**Replay.** Highlights and clicks each step of a diagram's path or a recorded one, and stops where a step is not found.
The annotator still gives the answer.

**Saving a correction.** It is stored next to the original path and never replaces it, so "actions correct" stays "no"
and the model's score does not change. Recording is optional: an annotator who cannot
find the correct path leaves it empty.

## 7. Website state

- Each site has its own saved browser session, kept only on the annotator's computer.
- The app warns when a page redirects to login, so an expired session is not taken for a missing page.
- Starting states (for example "2 items in cart") are recorded once per site and run with one click. Reset clears the
  site's session. *(my call)*
- Before a click that looks like delete, buy, send or log out, the app asks for confirmation.

## 8. Storage and results

Everything is stored on the annotator's computer, one file per graph, saved after every answer. On first start the app asks
for the annotator's name.

- **Export results** writes one file with the chosen graphs, answers, notes, reasons and recorded paths. Website sessions,
  passwords and example pages are never included.
- **Combine results** takes several people's files, matches graphs by fingerprint and writes a CSV of all answers, plus
  the rubric's scores: precision per annotator and agreement between each pair.

**Website content is not trusted.** The browser column has no access to the app's own functions, or files.

## 9. Order of work

Plan: `docs/superpowers/plans/2026-12-29-desktop-app.md`. Tests use a small local website with a login and a cart.

The Windows version is a zip to unpack and run. An installer needs a Windows machine (or Wine) to build.

## 10. Still open

Rubric: do unneeded steps make the actions wrong, and how is a row without a path judged? The app records the reason
("unneeded step", "no path") so either decision can be applied later without annotating again.
