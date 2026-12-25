# Frontend

A React application in `frontend/`, built with Vite and TypeScript into
`frontend/dist`, which the backend serves (`backend/rcman/spa.py`): its files
as they are, and `index.html` for every other path outside `/api/`. The Node.js
version is `frontend/.nvmrc`.

The `make` targets that set up, build and test it are in
[tests.md](tests.md#running). `cd frontend && npm run dev` runs a development
server that forwards `/api` to a local backend, the Terminal tab's WebSocket
included, at the address `frontend/vite.config.ts` names.

## Formatting and lint

[Biome](https://biomejs.dev) formats and lints the frontend: its TypeScript,
its stylesheet and its JSON files; it lints `index.html` too, whose
formatting, as HTML's, Biome leaves alone by default. `frontend/biome.jsonc` names the files it
covers and holds every setting that differs from Biome's defaults, each with
its reason. Its version is pinned exactly in `frontend/package.json`, so a new
release of Biome cannot change what passes.

In `frontend/`, `npm run lint` checks without changing anything: formatting,
the lint rules and the order of imports. Any finding fails it: an error or a
warning does, and the recommended rules Biome reports as infos, which would
not, are raised to warnings by name in `frontend/biome.jsonc`; a test in
`tests/test_make.py` asks Biome which rules it runs at info and fails on one
left out. `npm run format` applies the
formatting, the order of imports and Biome's safe fixes. `make lint` and
`make format` run them after ruff (see [tests.md](tests.md#running)).

A finding is answered first by fixing the code. Where a rule is wrong for
one place, it is suppressed there, with the reason after the colon:
`// biome-ignore lint/<group>/<rule>: <reason>` — in JSX
`{/* biome-ignore lint/<group>/<rule>: <reason> */}`, and in CSS a
`/* … */` comment of the same form. Biome refuses a suppression without a
reason, and reports one that no longer suppresses anything, so a suppression
fails the check once its subject is gone. Where a rule is wrong for whole
files, it is switched off or scoped in `frontend/biome.jsonc`, with a comment
giving the reason; Biome does not report a setting there that no longer
matters, so a suppression at the site is preferred.

## Rules it keeps

- **The server validates; the page shows what it said.** `src/api.ts` is the
  only way to the backend, the Terminal tab's WebSocket included
  (`api.openTerminal`), but for one named exemption: a download from the Files tab is the browser's own (`browser.download` in `src/browser.ts`, to
  `downloadUrl`), because only the browser can save an answer that streams in as a file without
  holding it in memory, and there is no service worker to do it for the page; the check that
  comes before each download goes through `src/api.ts` (`api.files.check`, `checkChosen`), so its refusal is
  shown; every failure the server describes becomes an
  `ApiError` carrying the problem details as sent, built by `problemFrom`, which also turns the
  problem details an answer reports, as Commit & Push's `push_problem`,
  into one; `src/ProblemView.tsx` shows them — the title,
  each field error, and a raw screen, failed checks with what each ran and
  got back under its name and how many lines were not shown, the server a problem is
  about with its screen, what a delete left, or what git said and how many
  lines more, when the server passes one.
  Each input carries its field's name in its `name` attribute. A form shows
  each refused field's message right under its input (`useFieldErrors` in
  `src/ProblemView.tsx`: the input is `aria-invalid` and described by the
  message, which keeps any help it already had, and focus moves to the first
  refused field), and passes `ProblemView` its labels by field name and
  `inline`, so that the alert is the short summary
  (`m.problemCheckFields`) and lists only what no input of the form shows,
  named as the form names the field, or by the server's name for it where the
  form has no label. A form that does not show them under its inputs, the
  top bar's sign-out, lists them all. `src/forms.test.tsx` refuses every field of
  every form and checks each error is shown under its input or named by its
  label. A refusal that names a field only in its extras, as the limit below
  use does (`limit`), is shown under that field too.
  Forms are `noValidate` and no input carries a validation attribute, nor is of a type other
  than text, a checkbox or a radio (the Files tab's file chooser, a hidden input of its own outside
  any form that **Upload** opens, is no field), but for a secret typed where it is not shown, a password
  field in one of the cards `SECRET_CARDS` names (the GitHub token on Settings, the client
  secret on Service settings), each held to its card and its page so the exemption fails when
  its subject goes; `src/forms.test.tsx` checks every form. It finds every form in the source:
  each `<form>` in the page's own `.tsx` files under `src/`, known by the
  component that renders it and the function its `onSubmit` names, which a
  form must have, declared in that component as a function of its own, not
  wrapped, so that it keeps its name. A page the test visits must open each
  of them, and each that has a field must be opened by a page the label
  check visits; on screen the test knows a form by the same two, as React's
  development build records them on the form's element.
- **Every failure is an `ApiError`, and the page names its own.** `request()`
  in `src/api.ts` gives a failure that is not the server's problem details one
  of the page's own codes, each with its message in `src/messages.ts`:
  `UNREACHABLE` when `fetch` rejects, or when the answer is a 502, 503 or 504
  that is not JSON — the proxy in front of rcman saying it could not reach it,
  since rcman's own answers are JSON; `SIGNED_OUT` when the answer is a
  redirect, which Caddy sends to the sign-in once the sign-in has ended and rcman's own
  routes never do, seen as an `opaqueredirect` because every request is sent
  with `redirect: "manual"`, and when the answer is the server's problem `not_authenticated`,
  which rcman itself answers a Microsoft session that ended or was refused with; and
  `UNEXPECTED_RESPONSE` for an answer that is
  not JSON, or an error without the server's `code`. A request's body is
  serialised before the request is sent and outside the `try` around it, so a
  body that cannot be serialised is a fault in the page, not `UNREACHABLE`.
  `asApiError` in `src/ProblemView.tsx` turns anything that is not an
  `ApiError` into `UNEXPECTED_RESPONSE`, and notes it as a `page_error`.
- **Only what the server allows is offered.** `ACTIONS` in `src/Servers.tsx`
  maps every server state to the actions it allows; its states are kept to
  the table in [runtime.md](runtime.md#server-states) by hand, and
  `src/Dashboard.test.tsx` checks that each card offers exactly its state's
  actions. Beside it, `KIND` gives each state its badge colour, `PRIMARY` the
  one action it leads with, and `m.states` and `m.nextStep` its name and what
  to do; `src/Servers.test.ts` holds each of them to the states in `ACTIONS`,
  and `src/workspaces-guide.test.ts` holds the table in `docs/workspaces.md`
  to all of them, and checks that every control its *The Workspaces page*
  section names in bold is text from `src/messages.ts`. A workspace's panel
  offers **Start** only while the workspace is ready, has no server, and its
  server could be read. **Stop workspace** is offered where the listing's entry says the
  workspace may be stopped now (`stoppable`) and **Start workspace** where it says it may be
  started (`startable`); each is shown waiting, **Stopping…** or **Starting…**, while its
  request runs and while the entry says one is under way (`stopping`, `starting`), and the
  page derives none of them. Every row of the list has a trash button, which acts on
  that row's workspace whatever is selected; it asks to delete a workspace only
  while it is ready, stopped or failed, or being made from a clone (`source` set), where
  it cancels the clone (`whyNotDeletable` in `src/Dashboard.tsx`), and for any
  other state, an empty workspace being made or one being deleted among them,
  says why it cannot, and sends nothing. Whether a server may start
  — the Claude account connected and not signing out — the server decides, so
  **Start** is offered regardless and its refusal shown. **Sign out of Claude**
  is offered only while an account is connected and not already signing out;
  while a sign-out waits, **Stop my servers and sign out now** is offered
  instead, so it is never stuck. Administration is offered only to administrators,
  and the server refuses everyone else regardless. What the server refuses
  everyone, it is not offered at all. The Claude versions page shows a
  roll-out as working while its request lasts, and offers no second one
  meanwhile, nor while the report says another runs; it offers neither **Use**
  nor **Roll out** for a version marked as failed, nor **Mark as failed** for
  the approved one, and offers marking and **Remove mark** while a roll-out
  runs, which the server allows; it offers **Delete** only for a version whose
  `delete_refused` is null, saying why in its place otherwise, and shuts it, as
  it shuts a roll-out, while a roll-out, a deletion or an upgrade of rcman runs; a person's workspace
  panel shows the version its server runs, and a quiet note while that is not
  the approved version (`claude_approved` in the Workspaces
  answer). **Rebuild** is offered where the listing's entry says a rebuild may be asked
  for now (`rebuildable`, which the server works out as its route does; the page derives
  nothing of it) and rcman is not being upgraded (`rcman_upgrading`), and shown waiting,
  **Rebuilding…** and disabled, while the entry's `rebuild.state` says one is under way
  (`RebuildAction` in `src/Dashboard.tsx`); it is primary only where the server says the
  workspace's devcontainer.json changed (`changed` true), in the Container card, and in a
  failed workspace's panel, where it is the way back. The Changes section is in the panel of
  every workspace that is ready and not being stopped or started, and in none other; the
  panel's tabs, **Terminal** and **Files** with them, are in every workspace's that is ready or stopped; the Files tab offers **Upload** only for a folder it has listed, and refuses before sending the names the top's listing says rcman keeps (`reserved`), which the server refuses regardless. The Settings page's GitHub
  token part asks whether a token is stored, and offers its field and Remove only
  once the server answers; when the server refuses the question, the part shows
  the refusal and no field.
- **The Changes section's rules**, which hold wherever it is shown: it names its
  workspace by id and holds no path; a workspace with no repository (the server
  answers `not_a_repository`) is said quietly (`m.notARepository`), with no
  error and no branch bar, and its branches are fetched once a repository has
  come to be. Commit is
  offered only with
  something staged and a commit author name set, and otherwise the section
  says why; a push can be tried on a branch that, as the status says, has
  a remote to push to (`push_has_remote`), and, when the status says it
  goes to GitHub (`push_to_github`), only while the same status says a
  token is stored (`github_token`), so a token git forgot after GitHub
  refused it withdraws it at the next refresh; otherwise the section says
  why, linking to Settings for the token; Push is offered where a push can
  be tried, the branch has a commit (`branch.commit`), which the section
  otherwise says it lacks, and where the branch pushes lacks a commit of
  it or is unknown (`push_ahead`), and Commit's menu, which holds Commit &
  Push, where a push can be tried and Commit is offered; Sync takes Refresh
  branches' place once the status is known, where a push can be tried, the
  branch has a commit, no merge is under way (`merging`, which a
  fast-forward refuses), the upstream, where there is one, is not gone
  (`ahead` and `behind` not null), and the branch and its upstream have not
  diverged (both `ahead` and `behind` above 0), which the section otherwise
  says (`m.diverged`); what a sync did is said (`m.synced`), and a push that
  failed after a pull is shown as the sync's refusal beside it; Switch is
  offered for a local branch other than the current one
  and for a remote branch no local branch tracks and whose name no local
  branch takes (`taken_by`), which it says otherwise; Stage selected and
  Unstage selected are shown only while their list has files, and enabled
  only while something is checked. The branch bar shows how far the branch
  is from its upstream only where it has one, and says where that upstream
  is gone (`ahead` and `behind` null); with no upstream it shows nothing,
  since the status says only whether one is set, not whether the branch is
  on the remote. git's own refusals, which
  rcman cannot know in advance, are shown as git gave them.
- **Each form leads with what it does.** Its submit button is its one
  `primary` button, or its one `danger` button where what it does cannot be
  undone, such as deleting a workspace; its other buttons are plain or
  `secondary`, such as Commit & Push in Commit's menu, and a dialog's choice is
  a form too, the one that says why a workspace cannot be deleted included, whose
  button is `primary`. `src/forms.test.tsx` checks every form, and
  that only the forms it lists as destructive, or as leading with `danger`
  in place, use `danger`: signing out of Claude and finishing a sign-out at
  once have no dialog, the button is the choice. The top bar's sign-out form, in the account menu, is
  one exemption, named in that test and held to its subject: its button is
  plain, in one group with the box that says what happens to the servers. A workspace's speed
  (`form.speed`, `src/Speed.tsx`), one in each row of a table, is the other, named and held to
  its subject the same way: its one submit is a subtle icon-only button, as every icon-only
  button is. The image viewer (`ImageViewer` in `src/Files.tsx`) is the one dialog with no
  form, since it only shows and asks for no choice, named in that test and held to its subject
  too: it holds no form and no primary or danger button. A button outside
  a form that opens such a form, such as a workspace's trash button in the list or
  the Users page's **Remove**, is a
  danger outline, `secondary-danger` (the list's rows draw their trash button quiet
  until it is pointed at or has focus, and with a mouse show it only on the row
  pointed at, the selected row and the row focus is in); `src/forms.test.tsx` checks the button
  that opens each form it lists as destructive. `src/styles.test.ts` checks
  that both look unlike any other button in both schemes.
- **Every piece of text not from the server is in `src/messages.ts`.** The
  words for each action `docs/audit.md` lists, and for each result, are there
  by code, and `src/audit-guide.test.ts` holds the two together; a code with
  no words is shown as it is.
- **A page can be skipped to and named.** The first thing Tab reaches is the
  **Skip to content** link, which moves focus to `main`; each page sets the
  browser tab's title with `useTitle` (`src/useTitle.ts`) to its name, then
  rcman's; the Workspaces page has its own `h1`.
- **No page is wider than the window.** Every table is inside `TableScroll`
  (`src/TableScroll.tsx`), a named box that scrolls sideways and takes focus, as
  WCAG 1.4.10 allows a table to;
  help pages' pipe tables, which the Markdown renderer has no syntax for, are
  split out of the Markdown by `src/markdownTables.ts` and drawn by
  `src/Docs.tsx`, and `src/markdownTables.test.ts` finds every table in
  `docs/`. On a phone (the `max-width` query in `src/styles.css`) the top bar
  is one row, the sidebar a drawer, a help page one column, a dialog a sheet
  from the screen's foot, the tables of Users, All workspaces, the Audit trail and Monitor lists of rows
  (`table.stacked`), and the
  Workspaces page shows the list or the selected workspace's panel, not both
  (the `showing` class of `.dashboard`), the panel under one sticky bar of the
  way back and the switcher, which opens the workspaces as a sheet from the
  screen's foot, and the page's heading row out of sight while it is shown; the
  top bar names the page, so the heading row holds how many workspaces there
  are (`m.workspaceCount`) and **New workspace** in its short words
  (`m.newWorkspaceShort`), its `h1` and the button's whole name, its
  `aria-label`, kept for assistive technology; what is scrolled to stops below the bar over a panel
  too (`--panel-bar`). No test holds a page to it in a browser
  ([tests.md](tests.md#what-the-tests-no-longer-check)).
- **Big enough for a finger, and not zoomed in on.** On a touch screen
  (`pointer: coarse`), at any width, everything pressed is at least as high as
  WCAG 2.2's 2.5.5 asks, and a button or a navigation link as wide, as the touch
  screen's rules in `src/styles.css` set it; a rule that
  sizes a target of its own is named again in the touch screen's rules, which
  `src/styles.test.ts` checks against every rule that sets a `min-height`,
  with what is exempt named in `NOT_PRESSED`. A field's text is never smaller
  than a phone zooms in on (the field rules in `src/styles.css`), and the field rules set the font's
  family, never the `font` shorthand, which would reset its size; the
  viewport's meta tag in `index.html` never stops the page being zoomed, and asks for the on-screen keyboard to resize the page (`interactive-widget=resizes-content`), which `src/styles.test.ts` checks.
  With a mouse (`pointer: fine`) a control is a mouse's size, the `--control`
  token, which is at least WCAG 2.2's 2.5.8 minimum.
  No test measures the controls in a browser ([tests.md](tests.md#what-the-tests-no-longer-check)). The components that
  draw a `<Dialog>` or call `usePopup()` are named in the sources (`callSites` in
  `src/test/callSites.ts`, which reads every `.ts` and `.tsx` file of the page,
  knows the two by their import under any name, and fails on a site outside a
  component, in a component used more than once, or not marked with its
  component's name, the `data-component` that says what opened; it counts only the
  direct uses of the component that holds a site, so a component used once inside a
  wrapper that is itself used more than once is not caught). On a
  phone the top bar is one row: the menu button that opens the sidebar as a
  drawer, where you are, and the avatar that opens the **Account** menu. A top bar with no menu
  button, the backend's sign-in page's ([backend.md](backend.md#microsoft-sign-in)), starts at
  the page's gutter instead, where its card does.
- **Drawn by the design system.** A button's label sits in its middle, the controls of an
  action row (`.actions`) are of one height, the fields of a form are drawn alike, no box (a
  block bordered on every side, not a control) is inside another outside a dialog or pop-up,
  no link in the top bar or the sidebar is underlined, and a hovered button's text meets WCAG
  AA's contrast, and its icon 3:1, against what is behind it, in the light scheme and the dark;
  no test checks these in a browser ([tests.md](tests.md#what-the-tests-no-longer-check)). `src/styles.test.ts` holds the stylesheet to the
  [design system](#design-system)'s tokens, its buttons laid out alike for
  `<button>` and `a.button`, a field's visible focus, and the dialog's sheet.
- **Every dialog is the shared one.** `src/Dialog.tsx` is the browser's own modal
  `<dialog>`; `src/forms.test.tsx` opens every page and dialog it knows, and
  checks that every component that draws a `<Dialog>` (`callSites` in
  `src/test/callSites.ts`) is opened by one of them, each as a modal, and that no
  other file draws a dialog of its own. A dialog sits in the middle of a
  desktop's window and is a sheet from the foot of a phone's, but for the bare
  one, the image viewer, which covers the screen at every width; and a sheet
  keeps focus in it, closes on Escape and keeps its footer (a row of its
  buttons marked `footer`) above the on-screen keyboard; no test checks that in
  a browser ([tests.md](tests.md#what-the-tests-no-longer-check)).
- **Every colour is a custom property in `src/styles.css`**, with a value for
  a light scheme and one for a dark scheme, which the browser picks between by
  the system's setting; `src/styles.test.ts` holds the stylesheet to that and
  names the colours kept the same in both. It counts a word as a colour where
  jsdom's colour parser reads it as one, and only in custom properties and in
  properties that take a colour, since the parser also reads words such as
  `background` as system colours. Each pair of colours text is drawn in meets
  WCAG AA contrast in both schemes, which `src/styles.test.ts` works out: the
  pairs are read from the stylesheet, a rule's text colour on its own
  background, or, where it has none, on each background text may be drawn on
  (`CANVASES`), and a field's border and focus are held to 3:1 against the
  field. The Terminal tab's colours are the `--terminal-*` properties, which
  `src/terminalTheme.ts` reads into xterm.js (`THEME` names each, and
  `src/styles.test.ts` holds every one it names to both schemes); xterm.js's own
  `xterm.css`, whose colours are written out, is not imported: what xterm.js needs
  of a stylesheet is in `src/styles.css`, with its colours taken from those
  properties; since those rules take the outline off xterm.js's own element, the
  screen shows where focus is (`.terminal-screen:focus-within`). No rule of rcman's
  names a class xterm.js puts on its own elements, such as `terminal`, which is why the
  Terminal tab's card is `.terminal-card`; the screen, not the card, clips what xterm.js
  draws, so that the special keys' pop-up hangs over it whole.
- **Each kind of status dot has its own shape.** `src/workspaces-guide.test.ts`
  reads each `.dot-<kind>` rule in `src/styles.css`, requires the shapes to
  differ, and holds the shape table in `docs/workspaces.md` to them.
- Links between help pages — a page's file name, optionally followed by a
  `#part` — stay inside rcman; other links open in a new tab.

## Design system

`src/styles.css` is the design system, in the order its opening comment
gives: the tokens, then the base elements, the shell, the shared components,
each page's own parts, and last the phone's and the touch screen's rules. The
tokens are custom properties of `:root` — the type, the spacing on a 4px grid,
the corners of a control, a card and a pill, a control's size with a mouse
and on a touch screen, the shell's sizes, the elevations, and the colours,
which the dark scheme gives values of their own; their values are there, not
here. The rules it keeps:

- Plain CSS, no component library, no font and no icon package: the system's
  own face, and the icons of `src/Icons.tsx`.
- One accent, a saturated blue with white on it, for the primary action, the
  page where you are, the selected row and focus in a field; a state's colour
  only for that state, as text, a dot, a pill's tint or a message bar's.
- Buttons are laid out alike for `<button>` and `a.button`: a row, their label
  in the middle, a control's height. The kinds are plain, `primary` (a form's
  one leading button), `subtle` (icon-only buttons and quiet actions),
  `danger`, `secondary-danger` and `secondary`; [Rules it keeps](#rules-it-keeps)
  says which a form leads with.
- One look for every field, its border showing where focus is.
- One bordered level: a card (`.card`) holds no box of its own; what is inside
  is divided by strokes. A shadow is only on what floats over the page: a
  pop-up, a dialog, the phone's drawer.
- Hovering is drawn only under `(hover: hover)`, where a pointer can hover; the
  plain button's hover is in `:where()`, so that it weighs nothing against a
  kind drawn by a class of its own, and is not drawn on a button that is
  disabled, by `disabled` or by `aria-disabled`, and a kind whose hover differs says so in
  a rule of its own; with
  forced colours what a background marks, as the page where you are, is
  marked by an outline too, and a field's focus keeps a transparent outline
  for forced colours to draw.
- Pivot tabs underlined in the accent; states as tinted pills (`.badge-*`);
  problems, warnings, what to know and what was done as message bars
  (`src/MessageBar.tsx`, `.message-*`), each with its icon, which are never
  boxes; list rows (`.list-row`), divided by strokes, with the accent's bar on
  the selected one's quiet tint; empty states (`.empty-state`): an icon, a
  title, one line and the action.
- Every page's title in `.page-head`, its leading action at the other end; a
  page of cards one under another (`.cards`); a card's own head and foot
  (`.card-head`, `.card-foot`) and a card whose rows run edge to edge
  (`.card.flush`), as a table's do, what was last done in it said under its
  head (`.card-status`, a live region that takes no room while it says
  nothing): a small quiet heading row, rows divided by
  strokes, and on a phone a cell on one line, so that a wide table scrolls
  sideways inside its card. A table marked `stacked` is instead, on a phone, a
  list of rows drawn from the same table, as a mobile list view has them: the
  headings kept for assistive technology only, the row's lead in bold on its
  first line with what is done or what came of it at the right, the rest muted
  under it, a dot between each value, and a value that alone does not say what
  it is shown after its column's name (`data-label`, `.named`), which is not
  read, since the column's heading names the cell; since
  a table drawn other than as a table loses its roles, the markup says them
  outright (`ROLE` in `src/TableScroll.tsx`). A row's several actions are then
  one subtle **More actions** button whose menu holds them; facts as rows of a definition list (`dl.facts`); what cannot be undone
  set apart at a card's foot under a stroke (`.danger-zone`).
- Anthropic's design guidance, vendored in
  [.claude/skills/frontend-design/SKILL.md](../.claude/skills/frontend-design/SKILL.md),
  is applied within these rules.

The tests that hold the stylesheet to them are under
[Rules it keeps](#rules-it-keeps).

## Layout

| File | What it is |
|---|---|
| `src/App.tsx` | Who is signed in, the routes, from `PAGES` and `ADMIN_PAGES`, the skip link and `main`'s focus target, and the chrome (`Navigation`): the top bar, with rcman's mark leading home, the name of the page where you are, an icon link to Help and the person's avatar, the first letter of their address, which opens the **Account** menu, a `usePopup` holding the address they are signed in as (`m.signedInAs`) and **Sign out of rcman**, a plain button in one group with **Keep servers running after sign-out**, which leaves through `away` for oauth2-proxy's sign-out; and one `<nav>`, the sidebar of the pages that have an icon in `PAGES`, then, for administrators only, the **Administration** group built from `ADMIN_PAGES`, the page where you are marked. On a phone the stylesheet makes the same `<nav>` a drawer, which the top bar's menu button opens as a `usePopup` that also closes when a page is chosen and when the page changes; opened, it puts focus on the page where you are, a page chosen in it puts focus on `main`, and the page dimmed beside it is a scrim of its own, inside the pop-up, which takes a press and closes the drawer, so that the press reaches nothing under it |
| `src/Pages.tsx` | `PAGES`, the pages everyone signed in is offered, with each one's name, its title and, for those the sidebar offers, its icon; the routes and the sidebar are built from it |
| `src/Dialog.tsx` | Every dialog: the native `<dialog>`, opened with `showModal()` as it is drawn and closed as it goes, so that focus moves in and stays, the page behind cannot be reached, and focus returns to what had it; named by its heading, in its head, what it holds in its body; Escape asks its parent to close it unless `closable` is false, as while the Limits dialog saves, and so does the cross after its body, **Close dialog**, which comes last so that focus starts on what the dialog asks and is disabled while it cannot be closed; focus on its first control, or on itself (`focusDialog`); `large` for one that holds several forms; `bare` for the image viewer, with no head, body or cross, named by its title as `aria-label`, covering the whole screen at every width (`.viewer`) and drawing what it holds, its own Close among it; `onKeyDown`, given every key pressed in it first; marked with the name of the component that draws it (`owner`, as `data-component`), which says what opened. The stylesheet centres it, and on a phone makes it a sheet from the screen's foot; a row of its buttons marked `footer` keeps to its foot while the rest scrolls |
| `src/AdminPages.tsx` | `ADMIN`, the administrators' pages by name, each with its icon, which the links in the administrators' warning and Monitor's link to **Service settings** use, and `ADMIN_PAGES`, the same pages in the order they are written there, which the sidebar's **Administration** group and the routes are built from: Monitor, Users, All workspaces, Claude versions, the audit trail, Service settings and rcman release, which `src/Nav.test.tsx` holds |
| `src/Dashboard.tsx` | The Workspaces page, under its own `h1`, beside which **New workspace**, a primary button with its icon, opens its dialog (a name, and an optional GitHub address, each with one line of help, the whole story in `docs/workspaces.md`: with an address it posts to `/api/git/clone`, naming the workspace only when a name is typed, and otherwise to `/api/workspaces`; the server judges both and its refusal of either is shown under the field's label, the dialog staying open with what was typed; once made, the dialog closes and the new workspace is selected); the person's workspaces, a list in a card named by that heading, each a row (`.list-row`, the selected one marked) of its name's button, which holds its dot (`dotFor` in `src/Servers.tsx`) before the name, the dot's room kept where it has none, and under the name, with no label, its `device` (`WorkspaceNames`: small, muted, monospace, `translate="no"`, cut short with an ellipsis), hidden from the button's name and read as its description after the dot's kind, so that the button stays named by the workspace, its state as a pill while it is not ready or is being stopped or started (`WorkspaceStateBadge`), and its trash button, named after it, which opens the question for that workspace whatever is selected, or says why it cannot be deleted now; with no workspaces, the list is an empty state that offers **New workspace** in the heading's place, and there is no panel; beside the list the selected workspace's panel, or a placeholder saying to select one, and over the panel, shown only on a phone (`PanelBar`), a bar of an icon link back to the list (`m.backToWorkspaces`) and the switcher, a button showing the workspace's name, which its name holds (`m.switchWorkspaceFrom`), that opens a `usePopup` of the workspaces, each with its `device` under its name as in the list, drawn as a sheet from the screen's foot over the page dimmed by a scrim of its own, focus on the workspace shown; the selection kept in the address as `?workspace=`; the workspaces refreshed every `POLL_MS`, a refresh's failure shown until a later refresh works, and an answer older than one asked for since dropped. The panel's head holds its name, its state as a pill (`WorkspaceStateBadge`), where `source_page` is not null the repository it names, owner first, after its icon, a link to the page in a new tab named by the whole address (`source_page`, which the server derives; the page derives nothing from `source`), and then its `device` after the label **Device** (`m.device`), joined to it by a space that does not break, all in every state; the panel says in a message bar what a workspace being made, deleted or failed is, with the steps (`log`) in a figure while it is not ready, and for a ready one has three ARIA tabs (`TABS`), **Overview**, chosen first, **Terminal** and **Files**, moved between with the arrow keys, Home and End, each panel taking focus (`tabIndex` 0) as the WAI-ARIA tab pattern has it, the one chosen kept in the address as `?tab=` (none for Overview), replacing the entry, so that Back leaves the workspace rather than the tab, and whose files the Files tab shows, its folder or open file, its marked row and the file's line (`&space=`, `&path=`, `&file=`, `&line=`) with it, which go when another tab is chosen; Overview holds sibling cards, **Claude server**, which says the server is not read while a rebuild replaces the container (`server_error` `workspace_rebuilding`, which is no problem and gives the list's row no dot), **Container** (`ContainerCard`: one row of Rebuild and **Stop workspace** (`src/WorkspacePower.tsx`), focus going to the panel's heading once the workspace is stopped; what the container is made from, one line for every workspace, cloned or not (`m.containerIntro`), the server's `GET /api/workspaces/{id}/devcontainer` asked as the card opens and every `pollMs`, a failed or older answer taken as not known, an info message bar where it answers `changed` true, Rebuild, the rebuild's steps (`rebuild.log`) in a figure that announces new steps politely while one runs, and why the last one did not finish, `rebuild.error`, as a problem message bar, its first line in the open and the rest behind **Details**), then, only while the listing says forwarding is on (`forwarding`), **Ports** (`PortsCard`: each port the entry's `ports` gives, a list row of its label, or `m.portNumbered` where it has none, and its address, the server's `url` as it is, as a plain link in the monospace face that opens a new tab (`rel="noopener"`), described by the port's name (`aria-describedby`), with no button beside it, wrapping under the name at the left where it is too long for the line; a quiet line naming `forwardPorts` where it has none, and one saying the ports open once the container is made again, in the links' place, while a rebuild replaces it, `server_error` `workspace_rebuilding`, or, in its words (`m.portsPower`), that the workspace is stopped, being stopped or being started, in place of the ports listed (the server lists none only for a stopped workspace); the server marks each host shown as wanted, the page does nothing for it), and **Changes** (`src/Changes.tsx`, polled at the page's own `pollMs`), and Terminal `src/Terminal.tsx`, mounted when the tab is first shown, so that visiting a workspace takes over no terminal, and Files `src/Files.tsx`, mounted when its tab is first shown, so that visiting a workspace lists no folder; each tab's panel stays mounted, hidden, while another is shown, so that the terminal stays open; a stopped workspace (`halted`, shown as **Stopped**) keeps its tabs: its panel leads with a status region (`PowerStatus`), there while the workspace is stopped or starting (the entry's `starting`, which a restore or a stopped workspace's Rebuild bringing its container back gives as a Start does), so that the change between them is announced, which says it is stopped or that it is starting, and `Stopped`: the error of a start that did not bring it up, its first line in the open and the rest behind **Details**, and **Start workspace**, the panel's one primary, offered where the entry says `startable`, or else a quiet line saying why (the upgrade under way, `m.startUpgrading`, or `m.startNotNow`), which posts `/api/workspaces/{id}/start`, puts the entry the answer gives in the list's place, reads the list again after a refusal, which it shows, and says **Starting…** through `aria-disabled` and a guard, so that it keeps focus, while its request runs and while the entry says `starting`; once the workspace is up the button goes, and focus it held moves to the panel's heading; the Claude server card says in words (`m.serverPower`) that the workspace is stopped, being stopped or being started, by the entry's `server_error` code, with no problem shown; the Changes card is not there then; and the Terminal tab shows `TerminalNotice` of `src/Terminal.tsx` (`m.terminalPower`) instead of a terminal while the workspace is stopped or starting, a terminal open before being let go then, so that none opens unasked once it can again; a workspace that failed says why in a sentence (`src/workspaceError.ts`) with what the server said behind **Details**, and Rebuild where it may be rebuilt; while it is rebuilt, the panel says so in its place, and its steps are the last rebuild's (`rebuild.log`) wherever it had one. Rebuild asks first (`RebuildWorkspaceDialog`, whose button is primary: a rebuild keeps the workspace's files), saying what ends, everything installed outside the workspace's files among it, what is kept and that the commands in devcontainer.json run again, and for a failed workspace that there is nothing earlier to go back to; it posts `{"confirm": true}` to `/api/workspaces/{id}/rebuild`, puts the entry the answer gives in the list's place and refreshes it, and moves focus to the card's heading, or the panel's for a failed workspace, since the button waits from then on; a refusal is shown in the dialog, and the list refreshed. The question before a delete asks `/api/git/status` itself for a ready workspace, names the files not committed and the commits not pushed (`unsavedIn` in `src/Changes.tsx`), says so where it could not ask (a workspace with no repository has nothing to lose), and offers **Delete** only once the check has answered; after a delete the page says what was deleted, focus goes to the list's heading, since the trash button went with its row, and no workspace is selected where the deleted one was |
| `src/Changes.tsx` | The Changes card of a ready workspace's panel, for the repository of the workspace it is given by id: its heading with the branch bar (`src/BranchBar.tsx`) beside it as its toolbar, what keeps a push or a commit from being offered as message bars, the staged and not staged files, each list a flat group folding under a heading that counts its files and more, with its Stage selected or Unstage selected, a subtle button, beside it, its files' rows divided by strokes, a checkbox for each file that can be selected, named by the file's path, and Select all, each file's name a link that opens its folder in the Files tab with its row marked (`?tab=files&path=…&file=…`, the repository being the work folder at the top of the workspace's files, `REPOSITORY_FOLDER`), but a deleted file's, which is text, and each file's change as its letter (`m.changeLetters`) in a colour of its own, with its word (`m.changes`) as its accessible text and title; and at the card's foot, under a stroke, Commit, a split button whose menu holds Commit & Push, or why it is not offered, and the status line, "Checked …" (`m.checkedAgo`) worked out again every `CHECKED_TICK_MS` while the section is shown, and Refresh changes. `src/Changes.test.tsx` holds every change to a letter and a word, and the letters to differing. A list is open at first while it has files, opens when files come to it, and otherwise stays as the person left it. The status is fetched when the section opens, every `POLL_MS` while it is open and after every action; an answer older than one asked for since is dropped. Its branches are fetched when it opens, after every action and when the current branch changes. What is checked is kept across refreshes, for files still listed. A refusal is shown beside what was tried until any later action there works |
| `src/Terminal.tsx` | The Terminal tab, a card of a slim bar, which says how the terminal stands beside a status dot of its kind's shape and holds Reconnect, over the screen, edge to edge: a shell in the workspace over the WebSocket `api.openTerminal` opens (`ws:` or `wss:` as the page is, `binaryType` `arraybuffer`), opened as the tab is mounted and closed as it is unmounted — by another workspace selected, another page or the panel going. It loads `src/xtermView.ts` with a dynamic `import()`, so xterm.js is a chunk of its own that the page fetches only when a Terminal tab is first shown. A load that fails is noted as a `page_error` and said in words of its own (`m.terminalNotLoaded`), with a button that reloads the page (`browser.reload` in `src/browser.ts`, which the tests replace) in place of Reconnect: it fails for good where the page was loaded before an upgrade and names a chunk the new build does not have, and the reload gets the new `index.html`, which the backend serves for the browser to check again each time (see [backend.md](backend.md)). The screen is made only once the tab is shown with xterm.js loaded, so that it is never made, nor its size sent, in a hidden panel that cannot be measured; the socket waits for the screen. It sends the size first, as soon as the socket opens, and again on every fit that changes it, then what is typed as binary frames (`TextEncoder`), and draws what rcman sends; it says whether it is connecting, connected or closed, and, once closed, what closed it, in the words of `m.terminalClosed` for a `closed` frame's reason (a reason with none shown as it is), `m.terminalExited` for an `exit` frame, a `problem` frame's problem shown by `ProblemView`, rcman stopping for a close of `close_closing` with no frame, and otherwise the connection lost; **Reconnect** opens a new socket on the same screen, cleared, and puts focus in the screen, since the button goes as it is pressed; nothing reconnects by itself, so a terminal taken over elsewhere (`terminal_replaced`) stays closed. Reconnect is not offered where rcman would refuse another terminal: after a `problem` frame, and after a `closed` frame whose reason is in `REFUSED_AGAIN` (the workspace gone or stopped, its person signed out or no longer allowed in); `onFailure` is then called, so that the page refreshes what it shows of the workspace. Where that refresh still lists the workspace as ready, as it can just before a deletion or a sign-out reaches the list, the tab stays without Reconnect until another workspace is selected and then this one again, or the page is reloaded, either of which mounts a new Terminal tab. A socket that closes before it opened, as a refused upgrade does (the page is told no more), is noted as `unreachable` for `GET /api/terminal` (see [Reporting failures](#reporting-failures)) and calls `onFailure`, which refreshes the workspaces once, so that the page says whether rcman is not reached or the sign-in has ended. The screen's height is a share of the window's in `dvh`, which follows the browser's own bars as they come and go, with a floor; `interactive-widget=resizes-content` in `index.html`'s viewport tag has browsers that honour it, Chrome on Android, shrink it for the on-screen keyboard too, so the screen fits above the keyboard, while iOS Safari ignores the key and keeps its own behaviour. The screen is fitted when the tab is shown again and whenever its box changes size (`ResizeObserver`), and its colours read again when the system's colour scheme changes. While connected, and once closed until Reconnect, the bar holds **Copy terminal contents** (`m.terminalCopy`), an icon button with `CopyIcon` just before the special keys: within the press it reads the view's `contents` and hands them to `navigator.clipboard.writeText`, and the status line then says how many lines were copied, that only the screen was and why, that there is nothing to copy, or that the browser refused, as it also says where the page has no clipboard. That is said in place of how the terminal stands, so it goes before another copy, on any change of the phase, and after `COPY_SAID_MS`. While connected, the bar ends with the special keys (`src/TerminalKeys.tsx`); Shift, Ctrl and Alt held there are kept by the tab, in state and in a ref, so that what the screen hands on from the device's own keyboard goes with them (`typedWithHeld` in `src/terminalKeys.ts`) and lets them go, while what xterm.js sends of its own goes as it is: a paste, which a listener on the screen takes from xterm.js in the capture phase and hands to the view's `paste` (xterm.js's own `paste()`, the path its handler takes, bracketed where the shell asked), so that what that sends at once is known to be pasted, and a focus or mouse report; an arrow xterm.js sends for the mouse wheel, or for a finger's drag, on the alternate screen, where no program asked for the mouse, cannot be told from a typed one and takes what is held; they are let go when the connection ends. A key from the panel or the field is sent through the screen's `input`, with what is held let go first, so that `onData`, the gate on typing while not connected and the socket are the ones typing uses; **Send** with the field empty sends nothing and lets go of what is held, a way to cancel it |
| `src/TerminalKeys.tsx` | The Terminal tab's special keys: a subtle button with `KeyboardIcon` (**Special keys**), which, while a modifier is held, is tinted in the accent and shows the held names, its name saying them (`m.terminalKeysHeld`), and opens a `usePopup` hanging from the bar's right over the top of the screen, the card's width on a phone, with no scrim; opened, focus goes to Esc, not the field, so that a phone's keyboard stays down. Esc, Tab and the arrows, an inverted T of glyphs each named by its word, send at once and leave it open; Shift, Ctrl and Alt are toggles (`aria-pressed`); the field, outside any form, and **Send**, or Enter, send what it holds, close it and put focus in the screen |
| `src/terminalKeys.ts` | What a key with Shift, Ctrl or Alt sends, as xterm.js's own keyboard sends it (`node_modules/@xterm/xterm/src/common/input/Keyboard.ts`), the arrows, Home and End in their application form while the shell has asked for application cursor keys; what the keys field's text sends (`sent`): a key by its name or a single character, with `ctrl+`, `alt+` and `shift+` before it, or else text, the held modifiers on its first character; and what a key typed on the device's own keyboard sends with the held modifiers (`typedWithHeld`) |
| `src/Files.tsx` | The Files tab, of one of two places, each a `FileBrowser` keyed by where its files are asked for, so that nothing said of one shows in the other: the workspace's own files, or the space everyone shares where the address says `?space=shared`, which is there whatever the workspace's state. It is a flush card of the folder the address leads to (`?path=`, the top where it names none): the folder it names, or the one of the file it names, which is then open over the page, or the one where nothing of the name is, which a warning message bar says (`m.filesMissing`). Only the listing's answer tells which (its `path`, `file` and `missing`), for a path from the top and for a full one alike, so what each path named is kept (`known`), set from the answer, or by the card itself just before it changes the address: following a link lists once, and opening a file, moving between images and closing list nothing. A path not known yet, and a folder other than the one listed, visited before or not, are listed with `api.files.list`, as is the folder shown on Refresh and after uploads and deletes, an answer older than one asked for since dropped; the folder is asked for as the address writes it where the address names it, so that one gone since is said to be missing; after a refusal, or while a name is said to be missing, Refresh asks for the address again; and once a workspace that was down is up, its folder is listed anew. Everything done in the card goes by the folder shown, never by the address, so that opening a file loses nothing said or selected; until the first answer the crumbs hold only the top. The address changes in place, and every change of its path drops the line and the marked row (`withPath`). The card has: at its head the switch between the two, the segmented radios of Monitor's History (`.span-picker`), which waits while an upload or a delete is under way and whose choice drops the folder from the address; the crumbs, a `nav` (`m.filesPath`) of links from **rcman** or **Shared**, the top, down to the folder shown, each opening its folder in place in the address; and four icon buttons, always there so that nothing moves and no focus is lost: Refresh, its icon turning while a listing is asked, Download, Upload, and, after a stroke, Delete in red (`secondary-danger`, with no outline). Download and Delete act on the entries selected, each on those it can (the server's `downloadable` and `deletable`), named with what they act on (`aria-label` and `title`) and `aria-disabled` while there is nothing; Download says when it leaves some out. Then its status line (`.card-status`), which says how uploads and deletes go; a row over the entries with **Select all** and, as a live region, how many are selected or **Preparing…**; and its entries, as the server orders them, folders first, a list named by the folder's path (`m.filesAt`) that takes focus when a folder is opened from the card, each a row of a checkbox in a label of its own, named after the entry, where it can be downloaded or deleted, its kind's icon, its name, a link opening a folder (or a link to one), a button opening a file (or a link to one) over the page, pressed anywhere on the row's main area as the link is, and text otherwise, its size (a file's only) and the time since it changed (`formatAge` of the listing's `now` less its `changed`, both the workspace's clock, its UTC moment as its title), muted, in tabular columns at the right, on a phone under the name with a dot between them, and Download, a subtle icon button named after it, which asks `api.files.check` first, waiting with **Preparing…** and its icon turning, focus kept, and then starts the browser's download (`browser.download`), or shows the refusal under the row, a folder over the limit with its size and the limit, one holding something that cannot be read with what and what to do; several selected go to `api.files.checkChosen`, whose `selection` the browser's download then names, a refusal said under the head (`ChosenRefusal`), while one selected downloads as its own row does. Both ways of opening load with `useOpened`, which asks `api.files.open` and keeps what it got with the path it is of, by the type the server sent it as and nothing else, an image as an object URL revoked once another path is opened or the opener goes, or text, so that no file's content is ever read as a page; another path, or the opener going, ends the loading. An entry the listing marks `image` opens in `ImageViewer`, a bare `Dialog` (`owner="ImageViewer"`, named by the file's name) over the whole screen on black, among the images of the folder as it was listed then, or alone where that leaves it out, with no wrap at either end, the address following once an image has loaded or failed, since a browser refuses one changed as often as a held key repeats: fitted, or zoomed through `ZOOMS` in a stage that scrolls natively, keeping the point in its middle as the zoom changes; a tap or click on the stage hides or shows the controls, shown as it opens with no timer, and Tab shows them hidden, focus on the first: the name (`translate="no"`) with `m.viewerCount`, Close, previous and next at the sides (`BackIcon`, `NextIcon`), and zoom out, the level (**Fit** or a percent, a status) and zoom in (`ZoomOutIcon`, `ZoomInIcon`), each at its end through `aria-disabled`; a swipe past `SWIPE` at the fitted zoom only, and the left and right arrows when fitted, move between images, and when zoomed the arrows pan by `PAN`; `+` or `=`, `-` and `0` zoom; moving to another image fits it; which image is shown is said in a hidden status (`m.viewerAt`); an image that cannot be drawn, or an answer that is not one, says so (`m.viewerNoImage`); it has no Download. Any other file opens in `OpenDialog`, a large dialog named after it, on which focus starts, so that the arrow keys scroll it, and from which it goes back to the name: **Opening…** while it loads, then a text node in a wrapped `<pre>` (or an `<img>` where the server's type says image), or why not (text over the limit with the limit, an image the browser cannot draw); the line the address gives (`&line=`, a number from one, past the end the last line) is a `<mark>` across the text's width that holds its line break, brought to the middle as it is drawn, or its start to the top where it wraps over more than half the dialog, without animation (`OpenedText`), outlined with forced colours, its number said in a hidden status (`m.filesOpenLine`); while a text is shown the stylesheet keeps the dialog's head and cross at its top as the rest scrolls, the name in two lines at most, and has what is scrolled to stop short of them and of the footer, in this dialog only (`dialog:has(.opened-text)`), whose scrolling is still the dialog's own, so that the arrow keys scroll it; **Download**, its one primary button, closes it and does what the row's does, a refusal for a file the listing leaves out said under the card's head, and closing it ends the loading and revokes the URL. Closing a file or the viewer gives focus back to the row it was opened from, or, where a link opened it, to the row of its name, else the list. Delete asks first (`DeleteDialog`, `danger`, naming each entry), then `api.files.remove` deletes them, what could not be deleted named with why, what was gone already said, focus kept on Delete; what is selected goes with the folder, and an entry no longer listed is not selected; a link whose target cannot be reached says so (`m.filesLinkOutside`) and has no Download; more entries than the server lists are counted under the rows; an empty folder is an empty state offering **Upload**; a refused listing, as a stale address's, is shown with `ProblemView` under the crumbs, which lead back; while the workspace is not up, by the code the listing gives for its server, a muted line (`m.filesPower`) in place of the rows, and nothing is asked. The row the address marks (`&file=`), as from the Changes card, is the selected row (`aria-current`), brought into view, its Download taking focus; while a file is open, its row is the one marked. **Upload** opens the browser's file chooser, and files dropped on the card, which outlines it in the accent with one line over the rows while they are dragged over it, do the same: a dropped folder is skipped and said, the names the top keeps are refused and said, and one question (`ReplaceDialog`, **Replace**, `danger`, or **Skip**, which sends only the others; closing it sends nothing) lists every name a file already has there, focus going back to **Upload**; then the files go one by one with `api.files.upload` (`overwrite` for those replaced), the status saying "Uploading name (i of n)…", each failure named in a problem of its own while the rest go on, a name the listing did not show that the server says is there (`file_exists`) asked about in the same question once the others have gone, and the folder is listed again; an upload or a download's check that ends after another folder was opened says nothing of the folder it was for, nor lists it. While the tab is shown, a file dropped elsewhere on the page is not opened by the browser |
| `src/api.ts`, `src/browser.ts` | `api.ts`, the one way to the backend ([Rules it keeps](#rules-it-keeps)): `api.get`, `poll`, `post`, `put`, `patch` and `delete`, `api.openTerminal`, and `api.files`, files at the base address of a workspace's or the shared space's (`filesOf`, `SHARED_FILES`): a folder listed, a download checked, of one path or of several entries, a file opened, as a `Blob` of the type the server gave it, until an `AbortSignal` ends it, which is not noted as a failure, nor is an answer begun and cut, which has words of its own (`m.filesOpenCut`) and which rcman logged, entries deleted, and a file uploaded, its body the `File` as it is, which the browser streams from the disk, with no progress, since only `fetch` can be told not to follow the sign-in's redirect; the files' `path` is sent even when empty, the top; and `downloadUrl`, a download's address. `browser.ts`, what the page asks of the browser itself behind an object the tests replace a part of: `reload`, and `download`, the browser's own download of an address, through a link with `download` |
| `src/terminalSocket.ts` | The terminal's protocol: `PROTOCOL`, which `tests/test_terminal.py` holds to the backend's (and so to [backend.md](backend.md#the-terminals-protocol)'s table) by loading the module with Node, for which it imports nothing; the resize frame and the reading of rcman's text frames |
| `src/xtermView.ts`, `src/terminalTheme.ts` | xterm.js and its fit add-on behind the few calls the Terminal tab makes, which the component tests replace (jsdom has neither a canvas nor a layout), among them `input`, which hands on what the special keys send as if it were typed and drops it while typing is not taken, `applicationCursorKeys`, from xterm.js's `modes`, `paste`, xterm.js's own paste, and `contents`, all it holds as text (`src/terminalText.ts`); it has a finger scroll the screen (`src/touchScroll.ts`): a `minimumContrastRatio` of WCAG AA's, so that colours a program asks for are readable too, and a cursor that blinks only where the system does not ask for reduced motion; the theme read from the `--terminal-*` properties. Both packages are pinned exactly in `frontend/package.json`, as Biome is: the stylesheet copies xterm.js's own rules, which name its classes, and the fit add-on reads xterm.js's internals, so a new release of either is taken only on purpose |
| `src/touchScroll.ts` | A finger's drag over the terminal (`scrollByTouch`), which xterm.js, scrolling on wheel events and by its own scrollbar, does nothing with: touch listeners on xterm.js's own element, which go with it, scroll by whole lines, the remainder carried over. In a shell they call `scrollLines`; on the alternate screen, or where a program asked for mouse reports that include the wheel, and only while typing is taken, each line is a `WheelEvent` at the finger, which xterm.js turns into an arrow or a report as it does a mouse's. The drag is the terminal's or the page's once it leaves the slop, and stays so until the finger lifts: the terminal's for every drag in such a program, and, with history, for every drag down, at the very top too, since a browser's pull-to-refresh would reload the page and end the shell, and for a drag up but at the newest line. The `touchmove` listener is not passive, since only preventing it keeps the page still. A tap, a sideways drag, a second finger and a touch on xterm.js's scrollbar are the browser's. It has no momentum |
| `src/terminalText.ts` | What **Copy terminal contents** copies (`contentsOf`): the active buffer's rows, wrapped ones joined, without the blanks at a line's end and the text's, and whether it is a full-screen program's screen alone |
| `src/BranchBar.tsx` | The branch bar: the branch lookup, a subtle button naming where the repository is, its branch's name in the monospace face, whose pop-up has a filter, which asks rcman nothing, over the local and remote branches listed, each a switch where one is offered; New branch, a subtle icon button of a plus, as Refresh is, whose pop-up holds its form; Refresh branches, which posts `/api/git/fetch`, or, where the section says a sync can run (`syncable`), Sync in its place, which posts `/api/git/sync`, each label calling only its own route, its icon turning while either runs; ahead and behind as muted arrows and counts, with `m.tracking` as their accessible text; and Push, a plain button. It is shown once either the status or the branches are known, so a status that cannot be had leaves the branches to switch to; the arrows and Push wait for the status |
| `src/usePopup.ts` | A pop-up opened by a button, as a disclosure: it closes on Escape, putting focus back on the button, on a press outside it and when focus moves outside it. Every pop-up a button opens uses it, the phone's drawer of the sidebar, the **Account** menu, the Workspaces page's switcher and Users' **More actions** among them. It is called with the name of the component that calls it, which its panel carries as `data-component`, which says what opened. The stylesheet places the branch bar's pop-ups against the Changes heading's row, so they stay inside the card at any width |
| `public/favicon.svg` | The tab's icon, `*rc` in white on a black circle, which `index.html` links; Vite copies `public/` into the build as it is |
| `public/manifest.webmanifest` | The installed app's manifest, which `index.html` links with no `crossorigin`: its name, its start and scope (the whole site), its own window (`standalone`), its colours and its icons. `src/styles.test.ts` holds its fields and colours, and `src/manifest.test.ts` every icon it names to a PNG of the size it states, and `index.html`'s links to it and to a 180-pixel `apple-touch-icon` |
| `public/icons/` | The installed app's icons: the favicon as it is, on a transparent ground, at the sizes the manifest names; a maskable one, the mark on a black square within the safe zone's circle; and the `apple-touch-icon` that `index.html` links for iOS, laid out as the maskable one |
| `src/TableScroll.tsx`, `src/markdownTables.ts`, `src/useTitle.ts`, `src/workspaceError.ts` | The box a table scrolls in, and `ROLE`, a table's roles said outright for one a phone draws as a list; the pipe tables of a help page; the browser tab's title; a failed workspace's sentence |
| `src/Icons.tsx` | rcman's own icons, inline SVG strokes on one grid drawn in the text's colour and hidden from assistive technology; the button or text they are in carries the name, from `src/messages.ts`. A new icon is drawn here in the same way, as `ZoomInIcon` and `ZoomOutIcon`, the image viewer's magnifying glasses, are; the page takes no icon package |
| `src/Servers.tsx` | A server's states, what each allows and shows, and its card: its state's pill and version, what to do next, a question it asks as a message bar, and its actions in one row; a workspace as the page lists it, `dotFor`, the dot it carries (a stopped workspace's not running, none while it is being stopped or started), `WORKSPACE_KIND`, the kind of pill its own state is drawn as, `WorkspaceStateBadge`, its pill, **Stopping** or **Starting** as waiting while it is being stopped or started and its own state otherwise, which the list's rows, the panel's head and All workspaces show, and `NOT_READ`, the codes for a server not read because of what its workspace is doing (`POWERING` among them: stopped, being stopped or started), which are said where it is shown and are no problem |
| `src/WorkspacePower.tsx` | **Stop workspace**, shared by the workspace's panel and All workspaces' rows: a plain button, named for assistive technology with the workspace's name (`m.stopWorkspaceOf`) so that one row's is told from another's, offered where the entry says `stoppable`, which posts `/api/workspaces/{id}/stop` at once, with no question, says **Stopping…** through `aria-disabled` and a guard, so that it keeps focus and a second press sends nothing, while the request lasts, which is until the container is stopped, and while the entry says `stopping`, and shows a refusal beside it until the workspace's state changes after the failure (the first entry read after it is the state the failure left, not a change), the list read again; the answer, the workspace as the page that asked shows one, is given to that page, and focus moves to what it names (`focusAfter`), since the button goes |
| `src/Speed.tsx` | A workspace's speed, for administrators, on All workspaces and in Monitor's Containers, in a column headed **Speed (×)** (`m.speed`), a multiple, which on a phone labels the cell (`td.named`, `data-label`): a form of a text field (`name="speed"`, `inputMode="decimal"`, named **Speed of** the workspace) filled with its speed, and an icon-only subtle submit button (the exemption under [Rules it keeps](#rules-it-keeps)) with `CheckIcon`, named and titled **Set speed of** the workspace, which sends `PUT /api/people/{person}/workspaces/{workspace}/speed` with the speed as typed, for the server to judge; Enter sends it too. While it is out the button says so through `aria-disabled` and a guard, its icon turning (`.spinning`), so that it keeps focus. What came of it, the speed and the cores the answer gives (`m.speedSet`), goes to the status line of the card or the page that shows it (`onSaid`), which is emptied as a set starts, so that a set said again is announced again; a refusal is shown under the field (`useFieldErrors`, `ProblemView`). What is typed is kept in the form, keyed by its workspace, with the speed the page read when it was typed, so that a new answer of the page's with the same speed never takes it away; once set, the field shows the speed answered, All workspaces reading everyone again after each set; once the page reads another speed than the one kept with it, as after a set or a change made elsewhere, the field follows the page's. It is not offered for a workspace being deleted, whose speed the server refuses |
| `src/Caret.tsx` | The caret of a disclosure button, wherever one has a caret, turned by its `aria-expanded` |
| `src/Claude.tsx` | The **Claude** page (`ClaudePage`), the account's state read once as the page opens, as a form sheet in a card: the account's address as its title, with its state as a pill (`m.claudeStates`), or that none is connected; what to know of that state as a message bar; the account's facts as rows of a definition list; **Connect Claude account** or **Connect again** where it is offered, the page's one primary button, which opens the connect flow in its place; and at the sheet's foot, under a stroke, a section of its own, **Sign out**: **Sign out of Claude** with **Keep servers running until the last one stops**, in the danger style, as is **Stop my servers and sign out now** while a sign-out waits, even where the sign-in has meanwhile gone |
| `src/Settings.tsx` | The person's own settings, in parts that are each saved on their own, each a card with its title and one line on what it is for beside its form, over it on a phone, and one line of help under each field, the whole story being in `docs/settings.md`; `FIELDS` is every setting it shows, and a test holds `docs/settings.md` to it; the GitHub token part, which stores or removes the token through `/api/github` and never shows it |
| `src/People.tsx`, `src/Everyone.tsx`, `src/Audit.tsx` | Administration. Users: beside the page's heading **Add person**, a primary button opening a dialog that adds a person by address, as a user or an administrator, and stays open with what was typed when the server refuses it; a table in a card of each person, their role, how many workspaces they have and their stored memory, CPU and process limits ("No limit" where there is none), with **Limits**, a subtle button, and **Remove**, a danger outline, which removes them after a confirmation; on a phone a list (`table.stacked`), each row the address in bold over the role, the workspace count and the limits that are set, its actions behind **More actions** (`PersonMenu`), a subtle icon button named with the person's address that opens a `usePopup` menu of **Limits** and **Remove**, Remove in danger's text, and that a choice closes, focus back on it; what was done said in a message bar, in a status region there before it; **Limits** opens a large dialog (a sheet on a phone) that reads `GET /api/people/{id}/limits` and holds a form for the person's limits and one for each workspace's, divided by strokes, each saved on its own with `PUT` (all three fields sent as typed, null for an empty one), with what each uses beside its title, a line of help under each field (`m.limitsHints`) and the long explanation folded under **How limits work**, one refusal shown at a time beside the scope it concerns and under the field it is about, focus moved into the dialog and back to what opened it, the row's **Limits** or its **More actions**, and the words about limits in `src/messages.ts` (`src/users-guide.test.ts` holds `docs/users.md` to them). All workspaces: every workspace of everyone's in one table in a flush card, as the Users page's (`TableScroll`, `table.stacked`, `ROLE`), sorted by its owner's address, then its name, a person with none not listed and no workspace at all an empty line (`m.everyoneNone`); its columns the workspace's name, its owner, its `device` and its session's name and Claude Code version (`translate="no"`), its state as a pill (the workspace's while it is not ready, **Stopping** or **Starting** while it is being stopped or started, `WorkspaceStateBadge`, and otherwise its server's, or **No server**), or why its server could not be read, its `server_error`'s title as a problem's pill (`badge-problem`), in its place, its speed (`src/Speed.tsx`), and **Stop workspace** (`src/WorkspacePower.tsx`) where the entry says `stoppable`; a workspace stopped is put in its row's place from the answer and everyone is read again, focus moving to the row's name cell (`tabIndex` -1); what a speed set came to is said in the card's status line (`.card-status`, `role="status"`, there before it says anything), as Monitor's Containers card says it. On a phone each row is the name with its state at the right, then the rest in a line, then its speed, labelled by its column's heading, with Stop at its right. The audit trail: loading until its first page is had, then a table in a card, on a phone a list (`table.stacked`) of the action and its result over who and the target, then the time, each action in plain words, dates in UTC, a failed result marked by a danger pill beside its code, a settings target read as a list, and **Older** at the card's foot |
| `src/Versions.tsx` | The Claude versions page, among the administrators' pages: the approved and previous versions as facts in a card of its own heading; beside them a card of the newest release, which the server suggests and nothing installs by itself, with **Roll out**, or, where the newest release is marked as failed, a line that says so and no **Roll out**, and the roll-out form; the installed versions, a table in a card, each with how many running servers use it, a **Failed** pill on one marked as failed, and on each that is neither approved nor marked **Use** and **Mark as failed**, and **Delete**, a danger outline, where the report's `delete_refused` is null (a version marked as failed among them), or else that problem's title as muted text in its place; the **Failed versions**, a table in a card of each mark, the newest first, with its reason, by whom and when, and **Remove mark**, which asks nothing first, and at the card's head **Mark a version as failed**, for any version, installed or not; and the servers running another version than the approved one, a table in a card, with the **Failed** pill beside a version marked as failed. **Mark as failed** and **Mark a version as failed** open `MarkFailedDialog`, the version (filled in from a row, or typed) and an optional reason, both judged by the server, a refusal shown in the dialog with what was typed kept; a mark made or removed is said in the card's own live region, and focus moves to the card's heading, since the button that had it may go with its row. **Delete** opens `DeleteVersionDialog`, which names the version and says what is lost (its file, so a later roll-out downloads it and runs the checks again), with a line more where it is the previous version or marked as failed, and whose **Delete version** sends the deletion; one at a time, the dialog not closable and every roll-out and **Delete** shut while it is out; then the dialog closes, the deletion or its refusal is said in the Installed versions card (its own live region, the refusal by `src/ProblemView.tsx` under the heading), and focus moves to that card's heading. A refusal that says the report shown is out of date (a roll-out under way, a version marked or its mark removed, or a version kept or gone, `STALE`) reads the report again. A roll-out is one request that lasts as long as the checks do; a refusal, the failed checks with what each ran and got back among them, is shown by `src/ProblemView.tsx`, and where the checks failed on a version the server names (`claude_checks_failed`'s `version`), **Mark as failed** below it opens `MarkFailedDialog` with that version filled in; once that version is marked, the refusal goes |
| `src/ServiceSettings.tsx` | The administrators' page **Service settings** (`m.navServiceSettings`, named apart from a person's own **Settings**), rcman's own settings, which hold for everyone: a page of cards (`.cards`), one per part, each a card as a Settings page part is (`.setting`), its title and one line on what it is for, read once as it opens and saved on its own with `PUT`, every field of it sent, a whole number as a number and anything else as typed, for the server to judge. **Monitoring**: `GET` and `PUT /api/monitor/settings`, the two intervals as text fields in seconds that ask for a number pad (`IntervalFields`, which the Monitor page's **Intervals** shares, with `help={false}`, which leaves out each field's line of help and its description, as it shares `asSent` and `INTERVAL_LABELS`), and the four scopes, **Host**, **Users**, **Containers** and **Storage**, as checkboxes in a group (`fieldset.choices`). **Port forwarding**: `GET` and `PUT /api/forwarding/settings`, **Forward ports** as a checkbox and the two timeouts as such text fields in the units their labels name, minutes and hours, which are the units the server takes; its words say what turning forwarding on and off does. **Files**: `GET` and `PUT /api/files/settings`, **Largest zip download (MB)** as such a text field, in megabytes of a million bytes, 0 for no limit, and **Largest file opened as text (KB)**, in thousands of bytes, with no line of help. **Microsoft sign-in**: `GET` and `PUT /api/microsoft/settings`, in the order of setting up the app registration in Microsoft Entra: the **Redirect URI** as one fact (`dl.facts`), its name over it at every width and drawn as the fields' labels are, then a `code` with `translate="no"` on its own line, which wraps after a slash where it can (`breakable`, a `<wbr>` after each slash that ends a part of the address, so the text copied is the address unchanged), and **Copy**, a `secondary` button, beside it (under it, across the card, on a phone), whose copy is said in the card's status line (`copied`) and whose failure is a problem message bar under the address; the two IDs as text fields with Entra's own labels, with no spellcheck, capitals or translation; **Client secret** as a password field (`autocomplete="new-password"`), sent only when something is typed in it, with a line saying whether one is stored; and **Allow Microsoft sign-in** last, a checkbox, since the server refuses it until the fields before it are filled. Where the server has no secret key (`available` false) the card holds a warning message bar and no form. Every other field has one line of help under it, which describes it; each card's **Save**, its one primary button, is named for what it saves (`m.monitorSave`, `m.forwardingSave`, `m.filesSave`, `m.microsoftSave`), a name that holds the words it shows, and is disabled while its save is out, the form `aria-busy`; the card's own status line, a live region after its form as a Settings page part's is, says **Saving…** (`m.saving`) meanwhile and then that it is saved, until a field of it changes. A refusal is shown under the field it is about and focus moves to the first refused field (`useFieldErrors`); a refusal that names no field is shown in the card. A card whose settings cannot be read says why and offers no form, and holds up no other card. `src/service-settings-guide.test.ts` holds `docs/service-settings.md` to the page's words and to its cards, and every link to its sections from the help pages to a section it has; `src/monitor-guide.test.ts` does as much for `docs/monitor.md`, both with the helpers of `src/test/guideNames.ts` |
| `src/Monitor.tsx` | The administrators' page **Monitor**: what the host, rcman's own storage, each person and each workspace container use now, as `GET /api/monitor` says rcman last collected it (see [backend.md](backend.md)), read as the page opens with `api.get`, whose failure is reported to rcman as any page's first read's is, and again `MONITOR_POLL_MS` after each answer with `api.poll`, whose failure is shown and not reported; each read is chained after the one asked for before it, so reads never overlap, and one timer waits at a time; beside the title, **Refresh**, a plain button with the refresh icon, posts `POST /api/monitor/refresh` and reads again at once after it is answered; it reads **Refreshing…** with its icon turning (`.spinning`, still under reduced motion) and is disabled while its request is out or the snapshot's `refreshing` is true, a timed round's among them, through `aria-disabled` and a guard in its handler, so it keeps keyboard focus and looks disabled as a `:disabled` button does, its accessible name staying **Refresh**, and a refusal is shown with `ProblemView`; a failed read is shown as the page's problem over the figures read before, until a read works. The heading row (`.page-head`) holds the title, then a status region (`role="status"`) that says **Saved.** (`m.saved`) after the intervals are saved, as a Settings page part's does, until **Intervals** opens again, then the buttons (`.monitor-controls`), the status's auto left margin (`.monitor-saved`) holding both at the row's end, the status just before the buttons, even while it is empty; on a phone the shared `.page-head` rules hide the title, as on Workspaces, leaving the status and the buttons at the right under the top bar. **Intervals** (`CollectionIntervals`), before Refresh, a plain button as Refresh is, with `ClockIcon` and its word as its name, shown once the monitor's settings are read (`GET /api/monitor/settings`, once, whose failure is shown), opens a `usePopup` hanging under the row of buttons at its right, no wider than the screen less its margins, holding a form of the two intervals (`IntervalFields` of `src/ServiceSettings.tsx`, with no help), filled with those saved each time it opens, focus in the first, **Save** (`m.save`), which sends `PUT /api/monitor/settings` with the scopes as they were read, takes the answer as the settings saved and closes it, focus back on its button, as New branch's does, and **Cancel**, which closes it; a refusal is shown under the field it is about. A round's `error` is a problem message bar under the title, while its time stays that of the last round that worked. The **Host** and **Storage** headings (`CardHeading`) say when the usage round and the disk round last collected, `m.monitorAt` and a `<time>` of its `collected_at` as a time of day in the browser's own time zone (`localTime`), quieter, in body text with tabular numerals (`.monitor-at`), the region named by the bare name alone; a round that has not collected leaves its heading the bare name. **History** (`HistoryCard`), a card before Host: at its head the span, a segmented group of radios in a `fieldset` whose legend is for assistive technology only (`SpanPicker`: one tab stop, the arrows moving the choice, the span chosen on the accent's quiet tint, underlined in the accent; on a phone a grid of three by two, each at touch size), its spans `SPANS`, kept by hand to the `Span` `Literal` of `backend/rcman/monitor.py` that `routers/monitor.py` takes, kept in the address as `?span=` (`useSpan`: none for Live, the default, an unknown one taken as Live), replacing the entry; it reads `GET /api/monitor/history` for the span when it opens and when a span is chosen, and for Live again whenever the snapshot's `usage.collected_at` changes, while another span keeps its answer until another is chosen; each read is chained after the one before, the first with `api.get` and the rest with `api.poll`, and a failed read is shown with `ProblemView` in the card over the charts read before; while a span just chosen is read, the charts of the one before are dimmed and `aria-busy`, and its read clears the error before it and the dimming as it ends, either way; with forced colours the charts' marks are drawn in system colours. Its two charts (`Chart`), side by side and on a phone one under the other, are figures of hand-drawn SVG stretched to their plot (`preserveAspectRatio="none"`, strokes `vector-effect: non-scaling-stroke`): **CPU of all cores** (`m.monitorCpuMachine`) from 0 to 100 % and **Memory** from 0 to the answer's `memory_total_bytes`, each the average as a line in `--meter-fill` over a light area, the peak a band of the same colour, lighter, from the average up to it, a point whose figure is null breaking the line, and gridlines in `--border`; the y axis's labels and the times under the plot are HTML in `--muted` with tabular numerals, placed by percent with no layout read, the times by `chartTime`, every other one left out where the plot's own width (a container query) is too narrow for five, a narrower width for the hours than for the dates; each SVG is `role="img"`, named by `m.monitorChartSummary`: the chart, the span, the lowest average, the highest peak and the latest average, the latest also beside the chart's name. An answer with no figure says so in one quiet line (`m.monitorHistoryNone`); while the Host scope is off the card is its empty state and nothing is read. **Host**, a card whose body is one grid (`.monitor-host-body`) that each list of facts (`dl.facts`) shares as a subgrid: CPU as a percent of one core beside the cores, memory used of the total, processes, each figure large in tabular numerals (`.figure`), and under **Filesystems** each filesystem by its path, with used, size and free, under a line that says each is the whole filesystem; CPU (out of the cores × 100), memory (out of the total) and each filesystem (out of its size) are bars (`Bar`: `role="meter"`, named by its fact's name, its `aria-valuenow` held to its maximum and its `aria-valuetext` the real figure, the text drawn over the fill), all one width, the widest text's, and processes plain; **Storage**, a card of facts: images, workspace volumes, other volumes and Claude Code versions, each large, the largest first and those not known after them, and their total under a rule, with a line that says the images count layers that belong to no image; **Users** and **Containers**, tables in cards, on a phone lists of rows (`table.stacked`), a container's state as its pill at the row's right. The Containers table is sorted by one of its four figures (`useSort`), each heading a subtle button in a `th` that carries `aria-sort`, memory with swap largest first by default; another column chosen sorts largest first and the one chosen again reverses, rows with no figure last either way, the sort kept in the address as `?sort=` and `&order=asc` (none for the default), replacing the entry; each of its four figures is a bar out of the container's `limits`, marked by a tick (`.limited`) and read as the figure of that limit (`m.monitorOfLimit`), or else out of the host's (every core, the memory's total, the size of the filesystem whose `roles` holds `podman`, the host's processes), and its text alone where neither is known; each figure's column is as narrow as its widest text, kept on one line, and its bars as wide; its CPU limit is the slowed cap where the workspace is slowed. Its last column, **Speed**, is each workspace's speed form (`src/Speed.tsx`, sending to the row's `person`), what a set came to said in the card's status line (`.card-status`); since every read may sort the rows again, the rows and their forms are keyed by the workspace, so what is typed stays, and React keeps focus and the caret across the move; a workspace being deleted has no speed form, since the server refuses it. On a phone the containers' figures are their text alone, the speed on a line of its own, labelled by its column's heading, and the headings are not shown. A scope that is off (null) is an empty state whose link leads to the **Service settings** page (`ADMIN.settings`), and a figure that is null reads **Not known**. `src/monitor-guide.test.ts` holds `docs/monitor.md` to the page's words |
| `src/format.ts` | Figures as the page shows them, with `Intl.NumberFormat` in the catalogue's language and a non-breaking space before a unit: sizes in decimal SI units, as Podman's are, rounded further than Podman rounds them (`SIZE`); a percent, with no space before the sign; a count; an age in the largest unit of which it is a whole one (`formatAge`); a moment as a date and a time in UTC, written alike wherever a page shows one so (`utcMoment`); and a time of day in the browser's own time zone, on a 24-hour clock with seconds and no date or zone, which Monitor's headings show (`localTime`), the zone read at each call, which `src/format.test.ts` stubs through `TZ`; and a time on a chart's axis in the browser's own time zone, the hour and minute for a span of a day or less and the month and day for a longer one (`chartTime`), the zone read at each call too |
| `src/Upgrade.tsx` | The administrators' page **rcman release** (`m.navRcman`, a noun as its neighbours are), headed **Upgrade rcman** (see [backend.md](backend.md#upgrading-rcman)): beside the heading **Upgrade rcman**, its one primary button, offered only while the report says one may be asked for, which opens `UpgradeDialog`, a question that says what an upgrade cuts off, whose button keeps its words while the request is out; once one is admitted, focus moves to the card's heading, since the button goes. In the card, the release rcman runs and the last upgrade as facts, each commit whole in a `code` that is not translated; under a stroke, with the option off, a message bar that says so and links the installation guide, and where none may be asked for, the server's reason. While the report says one is requested or running it is read again every `RCMAN_POLL_MS` with `api.poll`, a quiet read that notes no failure, so the restart it makes is not reported to rcman; how it goes, and how it ended, is said in the page's one live region, and once a followed upgrade succeeded **Reload page** (`browser.reload`) follows it. A failure shows its error line and says to roll back from a shell, linking the guide (`GUIDE_ROLLBACK`); `src/upgrade-guide.test.ts` holds `docs/installation.md` to the page's names and links. **New workspace** and **Rebuild** on the Workspaces page and every roll-out on the versions page are not offered while the server says an upgrade is under way (`rcman_upgrading`), and each page says why |
| `src/MessageBar.tsx` | A message bar: a problem, a warning, something to know or something done, with its icon, the element and its role given by what shows it |
| `src/Attention.tsx` | The administrators' warning at the top of every page, a warning's message bar, from `/api/attention`, naming each server on an unrecognised screen by its person and workspace, with a link to All workspaces; fetched on load and on every change of page |
| `src/Docs.tsx` | The help pages, from `/api/docs`: their contents, a column beside the article that stays in view, the page you are on marked, and the article in a card set for reading; on a phone the contents fold under **Help pages**, a disclosure button over the article, open on the index and folded on a page and whenever a page is chosen; a page chosen in them puts focus on `main`, as the sidebar's does |
| `src/clientErrors.ts` | The failures noted for rcman, kept until they are sent (see [Reporting failures](#reporting-failures)) |

The icons are `public/favicon.svg` rasterised by Playwright's Chromium and committed, not made
by the build: the mark is text, so what it looks like depends on the fonts of the machine that
draws it. They are made again whenever `favicon.svg` changes. Caddy lets the manifest and each
icon through without a sign-in, by their exact paths ([installer.md](installer.md#caddy)), so
a file added to the manifest or linked from `index.html` is added there too, which
`tests/test_install.py` holds.

A manifest has one set of colours for both schemes. Both its `background_color`, the splash while the
app opens, and its `theme_color` are the dark scheme's `--surface`, by choice; once the page
has loaded, the `theme-color` tags in `index.html` follow each scheme. There are no iOS startup
images.

There is no service worker. `backend/rcman/spa.py` relies on `index.html` being fetched again on
every load, so a page loaded after an upgrade names the new build's files, which a caching
worker would defeat; Chrome, Edge and Safari install the app without one, and it does nothing
offline.

## Reporting failures

A failure rcman could not see is reported to it, to be written to the journal
(see [the backend](backend.md#errors-from-the-page) and
[the journal guide](../docs/journal.md#errors-reported-by-the-page)). Its kinds
are `UNREACHABLE`, `SIGNED_OUT` and `UNEXPECTED_RESPONSE` from `src/api.ts`,
and `PAGE_ERROR` from `src/clientErrors.ts`; a problem the server sent is never
reported. A Terminal tab's socket that closed before it opened is an
`UNREACHABLE` for `GET /api/terminal`, with the close code in its message: the
browser says nothing more of a refused upgrade, so the page cannot tell rcman not
reached from a refusal. `noteFailure` in `src/clientErrors.ts` writes the original error to
the browser's console and adds a report to the queue, without the query of the
request or of the page. Alike failures — the same kind, method, path, status
and error name — are one report, counted, with the first and the last time;
the queue holds at most `MAX_QUEUED` reports, leaves out any more, and is in
memory only, so a reload loses it.

After any request that works, `request()` starts `sendReports`, which sends
the queue to `POST /api/client-errors` one report at a time; one sender runs at
a time, and it takes the queue again until it is empty. Its requests are quiet:
they note no failure of their own and start no sender, so the page never
reports its reports. A report rcman refuses is dropped; once rcman is not
reached, or the sign-in has ended, the report and those after it go back in
the queue for the next request that works. Each is given up after
`REPORT_TIMEOUT_MS` in `src/api.ts`, so one never answered does not hold up
the rest. Nothing of this is shown to the person.

What the person is shown of an ended sign-in is `src/ProblemView.tsx`'s: the `SIGNED_OUT`
error says so and offers **Sign in again** (`m.signInAgain`), a plain link, as a button, to
rcman's sign-in, `/oauth2/start`, with the page's own path and query, encoded, as where to come
back to: Google's sign-in at once, or the choice of Google and Microsoft while Microsoft sign-in
is on ([backend.md](backend.md#microsoft-sign-in));
the installed app has no address bar to reload from. It is a plain button, not a primary one,
since `ProblemView` often sits in a form that already has its one primary action. Caddy's own
redirect of a page asked for without a sign-in comes back with less of the query
([installer.md](installer.md#caddy)).

## Tests

- **Component tests** (Vitest, Testing Library, jsdom): `src/**/*.test.ts(x)`.
  Those that render anything render the whole app at a route, or, for a part
  that is on no page, that part on its own (`renderAlone` in
  `src/test/render.tsx`, with a page at each other path a test names to follow a
  link to), against `src/test/fakeApi.ts`, which answers from a table of routes
  in the backend's problem-details shape and records every call; a route
  answering `UNREACHABLE_REPLY` makes `fetch` reject, as a browser's does, and
  one answering `SIGNED_OUT_REPLY` answers an opaque redirect, as Caddy's
  redirect to the sign-in is seen. `renderApp` and `renderAlone` also return the
  router's current location, and `renderApp` takes `pollMs`, 0 unless a test
  gives one. `src/test/setup.ts` runs the role queries once before each file's
  first test, so that the suite passes on a loaded machine, and sets how long a
  `findBy*` or `waitFor` waits to the component tests' step (see [Limits and
  time in the tests](#limits-and-time-in-the-tests)). After each test it empties
  the queue of reports (`forgetReports`) and forgets the sender
  (`forgetSending`), so that neither sends during the next test. It puts
  `src/test/fakeXterm.ts` in the place of `src/xtermView.ts` for every test, and
  installs before each `src/test/fakeSocket.ts`, a WebSocket that records each
  socket opened and what the page sent on it, closes as a browser's does, its
  close event a moment after `close()`, and through which a test plays rcman's
  end, and `src/test/fakeLayout.ts`'s ResizeObserver, which is never told of a
  change, and `matchMedia`, which says the light scheme and counts who listens
  for its change; jsdom has neither. jsdom has the `<dialog>` element but not
  its behaviour, so `src/test/fakeDialog.ts` stands in for `showModal()`,
  `close()` and Escape, as the page relies on the browser's own dialog to
  behave: focus moves into it, Escape cancels it and closes it, and focus
  returns; it cannot keep the page behind out of reach. No test holds it, or
  `src/test/fakeLayout.ts`, to a real browser
  ([tests.md](tests.md#what-the-tests-no-longer-check)). The tests that hold a
  guide in `docs/` to the page read its tables with `guideTable` in
  `src/test/guideTable.ts`, and the tests that read `src/styles.css` take its
  comments out with `uncommented` in `src/test/css.ts`.
- **One test for each thing a person relies on.** Each page and part has one
  test for each thing a person or an administrator relies on it for, on the path
  where it works, and the guards above, each scanning check with one planted twin;
  a failure is tested where showing it is the behaviour. `src/test/hangGuard.test.ts`
  is the frontend's side of the hang guard: it holds that a test, a `findBy*`, a
  `waitFor` and `waitForIt` run under the tier's bounds, and that a `findBy*` and
  `userEvent` finish under fake timers. What that gives up is in
  [tests.md](tests.md#what-the-tests-no-longer-check).
- **No browser tests.** No test drives the page in a real browser; what that leaves
  unchecked is in [tests.md](tests.md#what-the-tests-no-longer-check).

### The screenshots

`make screenshot` ([tests.md](tests.md#screenshots)) captures a page of the built frontend
served by the real backend from `devtools/world.py`: workspaces on the host runtime with the fake
`claude`, and the people alice, an administrator whose Claude account is signed in, and bob,
whose is not, each signed in by oauth2-proxy's identity header, which the capture sets for each
browser context. Run as `python -m devtools.world`, the backend serves on a port of 127.0.0.1
the system gives, prints its origin, and shuts down when its standard input closes or on
SIGTERM. It makes its world in a held folder under `/tmp` (`held` in
`devtools/held_folders.py`), holds it while it runs, and when it shuts down, or fails to start,
stops the tmux servers in it and removes it; one a killed run left is cleared by the next, by
the rules in [tests.md](tests.md#what-a-killed-run-leaves). So runs at the same time do not
share a world, a port or a tmux server. The world has no repository and reaches no GitHub:
`frontend/screenshots/capture.ts` plants the screenshot workspace's repository in what the page
fetches. The capture gives Chromium `--disable-dev-shm-usage`, since `/dev/shm` is small in a
container, a workspace's among them, and runs in Node, which strips its types, so it imports
`src/messages.ts` by its file name (`allowImportingTsExtensions` in `tsconfig.json`); Node runs
no `.tsx`, so it reads the pages' paths from `src/Pages.tsx` and `src/AdminPages.tsx` as text.
The states of the capture's table (`STATES`) plant what the world cannot show by itself in the
answers the page fetches, among them a workspace that may be stopped, the question before a
Stop, a stopped workspace, its Terminal tab and one being started on the Workspaces page, the
Files tab's folders, a file opened as text and by a link at a line, a link to a missing file, an image in the viewer among two, refusals, drop target, questions, uploads, deletes and the shared space, planted in the answers it reads
and sends, and a
workspace an administrator may stop on All workspaces, and the Monitor page's History
card charting a planted hour with a gap and peaks above the averages (`history`), and a planted
week, its desktop view at a mid width (`history-week`); none of them stops, starts or uploads to a
workspace of the world. Besides the app's pages, the capture takes rcman's sign-in page,
`/oauth2/start`, which is the backend's, not the app's: its states turn Microsoft sign-in on in
the world first, saving planted IDs and a planted secret as alice, which the world's own secret
key, made for the run, lets it keep (`devtools/world.py`), and then show the choice and each
refusal the page words. The states of the Service settings page's Microsoft sign-in card plant
what the world does not have in what the card reads, or have the server refuse a planted tenant
ID.

### Limits and time in the tests

Every limit a test or the config gives is a hang guard of `src/test/hangGuard.ts`, or 0; no
test waits for a length of time. The component tests have a test's guard and a step's, half of it
(`UNIT_*`), a tier of their own, since a step in jsdom is a render and a fake fetch.
`tests/test_hang_guard.py` holds the values.

- `vite.config.ts` gives every test, hook and teardown the component tests' guard, and
  `src/test/setup.ts` gives Testing Library's `findBy*` and `waitFor` the step
  (`asyncUtilTimeout`). `vi.waitFor` ignores that, and its own bound is far shorter, so a test
  calls it only through `waitForIt` (`src/test/waitForIt.ts`), which gives it the step.
- Fake timers are plain `vi.useFakeTimers()`, which only the test moves. `src/test/setup.ts`
  gives Testing Library Jest's `advanceTimersByTime` in Vitest's place, so a `findBy*` or
  `waitFor` under fake timers moves the fake clock by its own interval between looks; a test
  that uses `userEvent` under fake timers sets it up with
  `userEvent.setup({ advanceTimers: vi.advanceTimersByTime })`, without which it waits on its
  own fake timer. Since a `findBy*` there moves the clock, an assertion of an exact time, as of
  the Changes card's "Checked …" (`m.checkedAgo`), comes right after the test advances the
  clock, with no wait between that could move it on.
- A test asserts that something did not happen only after a point it observed: what the page
  drew from the answer that would have caused it, the event that was to cause it, a module's
  import resolved, then one turn of the event loop (`turn` in `src/test/turn.ts`, a timer of no
  delay) for what follows; or, for what a timer would bring, under fake timers advanced past it,
  or with every timer waiting run and then the renders and effects they asked for
  (`pendingTimersRun` in `src/test/turn.ts`), where what the page might leave on a timer has no
  known length.

The timing guard (`tests/test_timing_guard.py`, [tests.md](tests.md#time-in-tests)) holds every
test, every file under `src/test/`, and `vite.config.ts` to this.
