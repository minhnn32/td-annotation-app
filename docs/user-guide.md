# TD Annotation: user guide

TD Annotation helps you check a transition diagram against a live website.
The diagram is on the left. The website is on the right.

> **Important.** This version (0.1.0) was tested on Linux only. We have **not yet started it on Windows**.
> If something does not work, tell the person who gave you the app. Say what you did and what you saw.

The pictures show a small test shop. Your websites look different.

## 1. Start the app

1. You get one file: `td-annotation-app-0.1.0-win-x64.zip`.
2. Right-click it. Choose **Extract All**. Do not start the app from inside the zip.
3. Open the new folder. Double-click **`TD Annotation.exe`**.
4. Windows may show **"Windows protected your PC"**. Click **More info**, then **Run anyway**.
   This happens because the app is not signed.
5. Type your name and click **Start**.

**Choose a name that no other annotator uses. Spell it the same way on every computer.**
`Aki`, `aki` and `Aki T.` count as three different people.

To start the app again, double-click `TD Annotation.exe` again. There is no installer.

## 2. Import your graphs

1. Click **Import folder** (all diagrams in a folder and its subfolders) or **Import files**.
2. Check each row. Nothing is saved yet.
3. Type the **Address** of each website, for example `https://www.example.com`.
   You type it once for each website.
   **Use the address your browser shows after the page has opened**, with `https://` and `www.` if they are there.
   Many websites send you from `http://example.com` to `https://www.example.com`: then the second one is right.
   Leave out the name of the page, such as `/index.html`.
4. Tick the rows you want. Click **Import**.

![The import preview](images/1-import.png)

- A file that is not a diagram is shown in red. It does not stop the others.
- A diagram you already have is not added again.
- Two different diagrams cannot have the same name. Change the name in the row.

**If the address is not right:** on **My graphs**, click **Edit** next to the website and correct it.
The app also notices it when a page opens at another address. It then shows this above the website:

> This website answers at https://www.example.com, but its address here is http://example.com. **[Use https://www.example.com]**

Look at the new address. If it is the same website, click **Use …**. Your answers, recorded paths, starting states and login stay.
Until you do this, the app is "not sure" about a replay or a recording that ends on the right page.
If the app says that the address belongs to another website in your list, tell the person who gave you the graphs.

## 3. My graphs

![My graphs](images/2-my-graphs.png)

- Graphs are grouped by website. **Edit** changes a website's name or address.
- **Open** starts at the first transition you have not answered.
- Tick graphs to use **Mark done**, **Skip for now**, **Remove from my list** or **Export results**.
- **Remove from my list** hides a graph. Your answers stay. Choose **Show: removed** to restore it.

## 4. Annotate

![The annotation page](images/3-annotate.png)

For each transition:

1. Click it in the list, or click its arrow in the graph. The website opens its **source** page.
2. Log in first if the website needs it (**Log in**). The login stays on your computer.
3. Answer **Source exists?** and **Destination exists?** (**Open** shows the page).
4. Do the actions of the path on the website, or click **Replay**.
5. Answer **Action(s) correct?**. Add a note if it helps.
6. Click **Next unanswered**.

Your answers are saved after every click. **Next graph** goes to the next graph you have to do.
When all transitions are answered, click **Mark done**.

**A screen is answered once per graph.** The answer counts for every transition that uses that screen.
If you answered the same screen in another graph of the same website, the app suggests your answer.
It counts only after you click **Confirm** (or **Confirm all**).

### What each answer means

The full rules are in the rubric. **To read it, click Help in the app.**
(The links to the [rubric](../src/renderer/rubric.md) in this guide work only in the project's repository.)

**Source exists? / Destination exists?**

| Answer | Meaning | Rubric |
|---|---|---|
| Yes | It is a real, normal page of the website. | [Screens](../src/renderer/rubric.md#screens-tab) |
| No → Error page | It shows an error, such as "not found". | [Screens](../src/renderer/rubric.md#screens-tab) |
| No → Goes to another page | The website at once sends you to a different screen. | [Screens](../src/renderer/rubric.md#screens-tab) |
| Can't check | You cannot load it: site down, no login, or it needs a forbidden action. | [Screens](../src/renderer/rubric.md#screens-tab) |

**Right unit?** This is asked after "Yes". It asks: is this address, or address pattern, **one screen**?
Please answer it. A screen without this answer is not counted as finished in the scores.

| Answer | Meaning | Rubric |
|---|---|---|
| Correct | All pages that match it are the same kind of page (same layout and purpose, different data). | [Screens](../src/renderer/rubric.md#screens-tab) |
| Too broad | It puts clearly different screens together. | [Screens](../src/renderer/rubric.md#screens-tab) |
| Too narrow | It is only one example of a wider screen, or two rows are the same screen. | [Screens](../src/renderer/rubric.md#screens-tab) |

**Action(s) correct?** This is asked only when both screens exist.

| Answer | Meaning | Rubric |
|---|---|---|
| Yes | Doing the actions in order, from the source, takes you to the destination. **All** paths work, and the labels are clear to a user. | [Transitions](../src/renderer/rubric.md#transitions-tab) |
| No | A step is wrong, missing or not found, a label is bad, or you end somewhere else. | [Transitions](../src/renderer/rubric.md#transitions-tab) |
| Can't check | A step needs a forbidden action (buy, delete, post…) or a login you do not have. | [Transitions](../src/renderer/rubric.md#transitions-tab) |

After "No", choose **Why?**: Wrong step, Missing step, Unneeded step, Bad label, No path. You can choose several.

**Do not delete, buy, post or send anything on a website you do not own.**
The app asks before many such clicks, but it cannot catch all of them.

### Screens with `{…}` in the address

`/item?id={id}` means many pages. The first time, go to one such page in the browser.
Then click **Use this page**. The app opens that example next time.

## 5. Record a correct path (optional)

If the path in the diagram is wrong, you can record the right one.
If you cannot find it, leave it empty.

1. Click **● Record path**. The source page opens.
2. Click on the website as a user does.
3. For a menu that opens when the pointer is over it: keep the pointer on it and press **Ctrl+H**.
4. The app shows **✓ Destination reached** when you arrive.
5. If a step has no clear name (for example an icon), type a name a user understands, such as `Cart`.
6. Click **Save path**.
7. **If you deleted a step (✕), replay your path.** The app no longer knows whether it works. Click **Replay** next to **Your path**.

![Recording a path](images/4-record.png)

- Use only actions on the page. Back, Reload or typing an address are not part of a path. The app warns you.
- The app does not save the text you type into fields. It never reads passwords.
- You can change your path later: **Edit names**, **Record again**, **Delete**.
- The path of the diagram is never changed.
- **Saving a path does not answer the question.** If the path in the diagram is wrong, choose **No** at "Action(s) correct?" yourself.

## 6. Replay a path

Click **Replay** next to a path. The app does the steps and shows each element.
**Stop** ends it. A replay **never answers for you**.

![Replaying a path](images/5-replay.png)

| Message | What to do |
|---|---|
| ✓ Reached the destination | The steps led to the destination. Check the labels too. |
| … **check yourself** what the steps did | You were on the destination before step 1, so the app cannot tell if the steps work. Do the steps yourself. |
| Already reached at step … the later steps may be unneeded | Look whether the later steps are needed. |
| … fill in … yourself | The app does not type text. Fill in the field, then do the other steps. |
| The page is …, but **at another address** | The app is not sure. The right page opened, but the website has another address than in the app. Click **Use …** above the website (see section 2), then replay again. |
| All steps were done, but the page is …, not … | First compare the website's address, the part before the page name, with the one in **My graphs**. If only that is different, correct it (see section 2) and replay again. If the page itself is another one, try it yourself before you answer "No". |
| A step is not found | Try it yourself before you answer "No". The website may need a starting state. |

## 7. Starting states

Some transitions need a prepared website, for example two items in the cart.

1. Click **Starting states ▾**, then **● Record new**.
2. Prepare the website. Give the state a name, for example `2 items in cart`. Click **Save**.
3. Later, click **▶ the name** to do it again.

![Recording a starting state](images/6-starting-state.png)

- A starting state **adds to** what is already there. To start from nothing, click **Reset** first.
- **Reset** logs you out and deletes the website's cookies and data. Your answers stay.
- If it has text fields (such as a login), the app stops. Fill them in, do not send, then click **Continue**.
- A starting state recorded with a login may stop when you are already logged in. Click **Reset** first.

## 8. Export your results

1. Go to **My graphs**.
2. Click **Export results** (all graphs, except removed and skipped ones).
   Or tick some graphs and click **Export results** at the bottom.
3. Save the file. Its name is like `Aki-2026-12-29.tdresults.json`.
4. Send this file to the person who combines the results.

**What is in the file**

- Your name, the time, and a random number of your app.
- For each graph: its name, the diagram, the website's name and **address**, its status and skip reason.
- Your answers and notes.
- Your recorded paths. For each step: its name, the **names and texts of the clicked element as read from the page**,
  how to find it again, and the page address.

- For each path: whether the recording reached the destination, and whether you used Back, Reload or typed an address.

The texts from the page can contain data, for example your user name in a button.
The app removes many secrets from page addresses, but not all of them. **Look at the file before you share it**
if the website showed private data: open it with Notepad. Each value is on its own line. Search (Ctrl+F) for your user name.

If a graph cannot be exported, the app names it and saves the others.

**Not in the file:** passwords, typed text, cookies and logins, example pages, starting states.

## 9. Combine results

One person does this. Everyone sends their results file to that person.

1. On **My graphs**, click **Combine results**.
2. Click **Add results files** and choose all the files.
3. Read the warnings and problems, if there are any.
4. Click **Save answers** (every answer, CSV) and **Save scores** (the scores, CSV).

![Combined results](images/7-combine.png)

- Graphs are matched by their content, not by the file name.
- People are matched by name. That is why each person needs one unique name.
- The app warns when one name comes from two computers, or two names come from one computer.
  **One person who used two computers also gets this warning.** Then nothing is wrong.
- In the scores file, the **warning** column repeats a warning on every line of that annotator. This includes the lines about
  agreement with other people, also when those numbers are right. Read the warning, then decide.
- Your own graphs are not changed.

## 10. Keyboard shortcuts

They also work while you use the website. **Help** shows this list too.

| Keys | Action |
|---|---|
| Ctrl+1 / Ctrl+2 / Ctrl+3 | Source exists? Yes / No / Can't check |
| Ctrl+4 / Ctrl+5 / Ctrl+6 | Destination exists? Yes / No / Can't check |
| Ctrl+7 / Ctrl+8 / Ctrl+9 | Action(s) correct? Yes / No / Can't check |
| Ctrl+Enter | Next unanswered transition |
| Ctrl+Shift+Enter | Next graph |
| Ctrl+P | Replay path 1 |
| Ctrl+H | While recording: add a hover over the element under the pointer |

## 11. Your data, and backup

Everything is stored on your computer, in this folder:

```
C:\Users\<your Windows user name>\AppData\Roaming\TD Annotation
```

To open it, press **Windows key + R**, type `%APPDATA%\TD Annotation` and press Enter.

- **Back up:** close the app. Copy the whole folder to a safe place.
- **Restore:** close the app. First **rename** the folder that is there now, for example to `TD Annotation old`.
  Then put the copy in its place, with the name `TD Annotation`. Do not copy it into the existing folder: that mixes old and new files.
- The folder contains your **website logins**. Do not give it to other people. To share results, use **Export results**.
- **New version of the app:** extract it to a new folder. It uses the same data. You can delete the old app folder.
  **Do not go back to an older version afterwards.** It may not be able to open your data.
- Deleting the app folder does **not** delete your data.
- (Advanced) To keep the data somewhere else, set the environment variable `TDA_DATA_DIR` to the **full path** of a folder,
  for example `D:\annotation-data`. With a path that is not full, such as `annotation-data`, the app shows an error and does not start.

**Messages about saved files** (at the top of the window; **✕** closes them):

| Message | What to do |
|---|---|
| Some saved files are damaged | The app used the backup copy where there was one. Check your latest answers. Import the diagram again only if its graph is missing from the list. Check your websites with **Edit**. |
| The saved file of "…" could not be read | Another program is using it. Nothing is lost. Close other programs and restart the app. Do not import the graph again. |
| … was made by a newer version of the app | Use the newer version. This version does not open or change the file. |

## 12. Known limits

- **Not yet tested on Windows.**
- **The app is not signed**, so Windows warns you the first time (see section 1).
- **Frames** (a page inside a page) are not recorded, not replayed, and clicks in them are not checked before they happen.
- **Another program's window:** links that open another program (mail, phone, other apps) do not work.
  We have not tested a replay while another program's window is in front. Keep TD Annotation in front during a replay.
- **Pop-up windows** open in the browser column. A sign-in that needs a separate pop-up window may not work.
- **Sign-in pages that wait:** if a sign-in page waits more than about half a second before it sends you back,
  a replay can stop there. Log in first, then replay again.
- Some websites forget the login when you close the app. Log in again.
- A recorded step whose text is only a number (such as a cart count) is found when 2 becomes 3.
  It may not be found when the number disappears, for example when the cart is empty.
- **Websites that ask for a password in a browser window** (basic authentication), and websites with a **self-signed certificate**,
  cannot be used.
- On a page that changes slowly without loading, a replay may click too early.
- During a replay, do not move the mouse over the website. It can close a menu.
- The app is in English.
