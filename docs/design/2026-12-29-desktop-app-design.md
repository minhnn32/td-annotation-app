# Desktop annotation app: design

Status: **draft, waiting for approval**. Items marked *(proposed)* are suggestions nobody has confirmed yet.

## 1. Why

Annotators find the web tool too slow, most of all when checking transitions by hand. They switch between the tool,
a browser tab and the path text for every row, and answer "does this page exist?" again and again: the Swag Labs
diagram from Qwen has 32 transitions but only 8 screens, so the question comes up 64 times, plus the Screens tab.
Each annotator also has several diagrams to do, and today an admin must import and assign them one at a time.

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
- Replacing the server or the web tool. Both keep working.

## 3. Ways to build it

| Option | For | Against |
|---|---|---|
| **Electron** *(proposed)* | Same Chromium engine on Windows and Mac, so recording and replay behave the same | Large download (100 MB or more) |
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
- **Remove from my list** hides the graph and keeps its answers, so it can be restored. Only an admin can delete a
  graph or its answers for everyone.

### Importing a folder

1. Choose a folder (subfolders included) or several files. `*.gold.json`, `*.gold.rejected.json` and
   `*.gold.meta.json` files are ignored.
2. A preview lists every file before anything is saved:

```
 File                         Name                 Site       Address              Items  Result
 [x] swaglabs.json            swaglabs             swaglabs   http://...:20001        32  already on server: add to my list
 [x] wagtail-haiku-5.5.json   wagtail-haiku-5.5    wagtail    http://...:20007       120  new
 [x] shop.json                shop                 shop       [type address]          18  address needed
 [ ] swaglabs.json (v2/)      swaglabs             swaglabs   http://...:20001        35  same name, different content: rename
 [ ] notes.json               -                    -          -                        -  not a diagram: item 0 has no origin
```

3. Import the ticked rows. A bad file never blocks the others, and a summary says what happened to each.

Rules:

- **Address:** diagram files do not contain one. The app suggests it from a known site whose name starts the file name,
  otherwise the annotator types it once per site.
- **Name:** the file name without `.json`, with characters the server does not allow replaced by `-`.
- **Same graph, same record:** files are compared by content. If two annotators import the same folder, both get the
  same graph on the server, so their answers can be compared.
- **Never overwrite:** the same name with different content must be renamed.
- **Who may import** *(proposed)*: every annotator, and the graph goes on their own list. An admin can also give a
  selection of graphs to several people at once.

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
  count only once confirmed. A "confirm all" button is offered. *(proposed)*
- **Patterns** such as `/inventory-item.html?id={id}` open the annotator's remembered example page. The first time, the
  app uses the page they are on when it matches.
- **Reasons for "no"** on actions: wrong step, missing step, unneeded step, bad label, no path. *(proposed)*
- **Keyboard shortcuts** use Ctrl/Cmd so they also work while the website has the focus.

## 6. Recording and replay

**Record.** Recording starts on the source page. Each click, hover needed to open something, and form submit becomes a
step. The app reports when the destination is reached. Steps can be deleted or renamed before saving.

- The label is the element's visible text. If there is none, or it is only a number, the app asks for a name a user
  would recognise (rubric v3.1: "Cart", not "2" or "Cart, empty").
- Next to each label the app keeps the element's role, selector and page address, so the path can be replayed.
- Text typed into fields is not saved, only that the field was filled in. Passwords are never read.
- Typing an address or using Back during recording is flagged, because a path must consist of actions on the page.
- Links that open a new tab open in the same browser column.

**Replay.** Highlights and clicks each step of a diagram's path or a recorded one, and stops where a step is not found.
The annotator still gives the answer.

**Saving a correction.** It is stored next to the original path and never replaces it, so "actions correct" stays "no"
and the model's score does not change. Recording is optional for a "no". *(proposed)*

## 7. Website state

- Each site has its own saved browser session, kept only on the annotator's computer.
- The app warns when a page redirects to login, so an expired session is not taken for a missing page.
- Starting states (for example "2 items in cart") are recorded once per site and run with one click. Reset clears the
  site's session. *(proposed)*
- Before a click that looks like delete, buy, send or log out, the app asks for confirmation.

## 8. How it connects to the server

The app signs in to the existing `td-annotation-tool` server and uses its API. Answers save as they are given; if the
connection drops they are kept locally and sent later.

Needed on the server, all as additions so current answers stay as they are:

| Addition | Purpose |
|---|---|
| Import several diagrams in one request, with a preview mode and a result per file | folder import |
| Content fingerprint and site on each diagram | recognise the same graph; group by site |
| Annotators may import, and assign a graph to themselves (today admin only) | managing their own list |
| Hidden / skipped state and reason on an assignment | managing their own list |
| Recorded paths and reasons on a transition answer, included in the export | corrections |

The live service is changed only after a database backup and when nobody is annotating. Website sessions, passwords and
example pages are never sent to the server.

**Website content is not trusted.** The browser column has no access to the app's own functions, files or server login.

## 9. Order of work

1. My graphs, folder import, browser column, answering transitions with screens included.
2. Recording, replay and saving corrections.
3. Starting states, answers suggested across graphs, reasons for "no".

Each stage gives a usable app. Tests use a small local website, including a Swag Labs-like cart and login, and cover
import (duplicates, bad files, name clashes), screen-to-transition answers, recording and replay.

## 10. Open questions

1. Is Electron fine?
2. May every annotator import graphs, or only admins?
3. Is recording a correction optional for a "no"?
4. Is there a Mac for building and testing? Without a paid Apple developer account, Mac users see a security warning the
   first time they open the app.
5. Rubric: do unneeded steps make the actions wrong, and how is a row without a path judged? Both are still undecided,
   and the app should show the final wording.
