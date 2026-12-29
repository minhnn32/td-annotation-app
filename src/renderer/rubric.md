# Transition diagram evaluation rubric (v3.1)

v3 (td-annotation-tool): each transition gets three questions: does the origin exist, does the destination exist, are the action(s) correct. Based on v2 of transition-diagrams-benchmark, which asked real / action / condition.

v3.1 (2026-12-18): labels are judged as a user sees them (see "Labels" under the Transitions tab). Under v3, a data label such as the cart badge `1` counted as correct.

For annotators (people or AI agents) judging one transition diagram produced by the pipeline.

There is no ground truth. **The live website is the reference**: you judge every item by opening the site in a browser and trying it.

## What you get

Each assignment has two tabs:

| Tab | One row per | You answer |
|---|---|---|
| Screens | screen in the diagram | `exists`, `granularity` |
| Transitions | transition in the diagram (origin, destination, action(s)) | origin exists, destination exists, action(s) correct |

Every row also has an optional note. Answers save as you go.

You only check whether what the system found is correct. You do not look for screens or transitions the diagram is missing.

Work independently: do not look at other annotators' answers.

## Ground rules

- Use a fresh browser profile (private window) as the diagram's viewer: logged out, or logged in with the credentials given for the run. Same viewer for the whole run.
- **Never** submit forms that create, change, delete, buy, post or send anything, and never log out, on a site you do not own. Search, filter and sort forms are fine with harmless input. If judging an item would need a forbidden action, answer `cannot_verify` (Screens tab: `cannot_access`).
- A **transition** connects two **different screens**. Moving between pages of the same screen (`/products/1` → `/products/2`) or opening an **in-page state** (modal, tab, menu) is not one.
- Judge what the site does now. If the site is down or changed so much that a row makes no sense, write `cannot_verify` / `cannot_access` and say why in `note`.
- Spend at most about 2 minutes on a row. When unsure, pick the closest answer and explain in `note`.

## Screens tab

Open the screen. One with `{...}` (e.g. `/inventory-item.html?id={id}`) is a URL pattern: open any page matching it.

**`exists`**: does it show a real screen of the site?

| Answer | When |
|---|---|
| `yes` | It shows a normal page of the site. |
| `error_page` | It shows an error (404, 500, "not found", empty error template). |
| `redirect` | It immediately sends you to a different screen (for example the login page). |
| `cannot_access` | You cannot load it (site down, needs a forbidden action, blocked). |

**`granularity`** (only when `exists` = `yes`): is the path or pattern the right unit?

| Answer | When |
|---|---|
| `correct` | All URLs matching the pattern show the same kind of page (same layout and purpose, different data). |
| `too_broad` | The pattern lumps together pages that are clearly different screens (for example `/{page}` covering both `/about` and `/cart`). |
| `too_narrow` | The pattern is one instance of a wider screen that should have a placeholder (for example `/products/12` listed as its own screen while `/products/{id}` is the screen). Also use this when two rows are the same screen. |

To check, open one or two other URLs that match the pattern (follow links of the same kind on the site).

## Transitions tab

Each row shows origin → destination, and how the system got there: a path of one or more actions on the origin page (e.g. `Open Menu → Dynamic Catalog → Lazy Load`). Open the origin, do the action(s) in order, and see where you land. For a form submit, use valid, harmless input.

| Question | `yes` | `no` | `cannot_verify` |
|---|---|---|---|
| **Origin exists?** | It is a real, normal page of the site. | No such page: an error page, or it always sends you somewhere else. | You cannot check: site down, or a login you do not have. |
| **Destination exists?** | Same as above, for the destination. | Same as above. | Same as above. |
| **Action(s) correct?** (only when both exist) | Doing the listed action(s) in order, from the origin, takes you to the destination. | A step is missing, wrong or not found, or it leads somewhere else. | A step needs a forbidden action (buy, delete, post...) or a login you do not have. |

- Judge the action(s) as a whole: the kind of action, the element named, and the order all have to be right.
- **Several paths**: answer `yes` only if every path works. If one fails, answer `no` and say which in the note.
- **No path recorded**: judge the action and the label shown. An empty label is not an error by itself.
- **Labels**: each step's label must let a user tell which element is meant, from what is on screen. The element's visible text, or a fair name for its icon or image, is fine (`Open Menu` for the ☰ icon, `Cart` for the cart icon). A label that is data or state rather than a name is not, even if the element can be found: the cart badge count `1`, or `Cart, empty` (a hidden screen-reader name). Answer `no` and write a better label in the note.
- `no` means you tried and it is wrong. `cannot_verify` means you could not try. "I did not find it quickly" is not `cannot_verify`: look inside menus first.

## How scores are computed

A transition is **correct** when all three answers are `yes`, **wrong** when any answer is `no`, and otherwise `cannot_verify`.

| Score | Definition |
|---|---|
| Screen precision | screens with `exists` = `yes` and `granularity` = `correct` ÷ screens not `cannot_access` |
| Transition precision | correct ÷ (correct + wrong) |
| Origin exists / Destination exists / Action(s) correct | `yes` ÷ (`yes` + `no`) for that question |
| Agreement | between every pair of annotators: raw agreement and Cohen's κ on screen `exists` and on the transition result (correct / wrong / `cannot_verify`), over items both answered |

Answers of `cannot_verify` / `cannot_access` are left out of precision, and counted separately so a high rate is visible.

The rubric measures only the correctness of what the diagram contains (precision); it does not measure what the diagram misses (recall).

## Edge cases

- **The action(s) end on another page** (for example the login page): Action(s) correct = `no`, unless that page *is* the destination.
- **Nothing changes, or only a pop-up, tab or menu opens**: you never left the origin, so Action(s) correct = `no`.
- **The destination exists but you could only open it by typing its URL**: Destination exists = `yes`, Action(s) correct = `no`.
- **Different viewers see different things** (a "Delete" button only moderators see): judge as the run's viewer only.
- **The page changed since the run** (new links, removed buttons): judge what you see now and mention it in `note`.
