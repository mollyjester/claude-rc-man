# Workspaces

A **workspace** is a place of your own on this machine, kept apart from
everyone else's and from rcman itself, where a Claude Code Remote Control
process can run: the workspace's **server**. The conversations a server hosts
— its **sessions** — appear in [claude.ai/code](https://claude.ai/code) and in
the Claude app, where you work with them, and they work on the files in the
workspace.

## The Workspaces page

The Workspaces page lists your workspaces under its heading, and shows the panel
of the workspace you have selected beside the list. **New workspace**, beside
the heading, makes another; while you have none, the list says so and offers
**New workspace** in its place. Each workspace in the list has a trash button of
its own, which deletes that workspace whichever one is selected (see
[Deleting a workspace](#deleting-a-workspace)); with a mouse it shows on the row
you point at, the row you have selected and the row you move to with the
keyboard.

Select a workspace by its name; the selected row is marked with a bar at its
left. A workspace whose server is running, waiting for your answer, has a
problem or is not running carries a dot before its name, whose shape and colour
say which, and pointing at a dot names it. A workspace with no server carries
none, except that one that failed to be made, or whose server rcman could not
read, carries the problem dot, and a stopped one the not-running dot; one whose
container a rebuild is making again, or that is being stopped or started, carries none:

| Dot | Shape |
|---|---|
| Has a problem | triangle |
| Needs your answer | ring |
| Running | filled circle |
| Not running | hollow square |

A workspace that is not ready says so beside its name: **Being made**,
**Failed**, **Being deleted** or **Stopped**, and one being stopped or started says
**Stopping** or **Starting**.

Under each workspace's name, in small grey letters, is its device name, such as
`rcman-ws-12`: the name claude.ai/code and the Claude app give its server, in
their list of devices and beside each of its sessions. It tells you which of
your workspaces a device there is. The panel's head shows it too, labelled
**Device**. rcman gives it when the workspace is made, after the workspace's
number rather than its name, and it stays the same for as long as the
workspace is there.

To make a workspace, choose **New workspace**, type its name in the dialog that
opens and choose **Create**; **Cancel**, the cross at its top, or Escape closes
the dialog. The new workspace is selected, and is shown as being made until it
is ready; that takes a moment, and longest for your first workspace. Without an
address a workspace is empty. When rcman refuses a name, the dialog stays open,
says why under the field and keeps what you typed; each of your workspaces has a
name of its own.

While an administrator has rcman upgraded from its web interface (see
[Upgrading from the web interface](installation.md#upgrading-from-the-web-interface)),
neither **New workspace** nor **Rebuild** is offered, and the page says why: no workspace is
made, cloned or rebuilt until the upgrade is done, since the restart it makes would cut one
short.
Your workspaces and their servers keep running through it.

To start from a repository on GitHub, give its address in **GitHub address
(optional)**, such as `https://github.com/owner/repository`, and choose
**Create**. rcman clones the repository into the new workspace: all its
branches, with the default one checked out. If you leave the name empty, the
workspace is named after the repository, and numbered (`repository-2`,
`repository-3`) when you already have one of that name. A private repository
needs a GitHub token in [Settings](settings.md); see [Git](git.md). Until the
clone is done the workspace is shown as being made, and its panel lists
**Steps so far**. A clone of a large repository can take a while, and the panel
does not show git's progress while it runs.

If the repository has a `devcontainer.json`, rcman reads it after the clone and makes the
workspace from the image it names, or from the default image where it names none and builds
none, running the commands it lists before the workspace is ready; the steps say what rcman is
doing, and the workspace is shown as being made until it is done. A repository without one gets
the default image, whose tools are listed in [the installation
guide](installation.md#what-the-installer-does). If the file describes an image to build, with a
Dockerfile or features, rcman builds it first: the steps show the build's progress, which can
take a long time for a big image, and when other builds are running, a line says that this one
waits for them to finish. The build uses a copy of the repository's files, not the workspace
itself, and cannot sign in to a private registry. What rcman supports and refuses is in
[devcontainer.json support](devcontainer.md). A change to the file afterwards, made in the
workspace or pulled into it, changes nothing by itself: the workspace's **Container** card says
the file has changed, and **Rebuild** applies it (see [The Container card and
rebuilding](#the-container-card-and-rebuilding)).

The workspace you have selected is part of the page's address, so reloading
the page keeps it, and the browser's back button returns to the workspace
selected before.

The panel's head shows the workspace's name and its state, and, for a workspace
cloned from GitHub, the repository, owner first, as a link that opens its page
on GitHub in a new tab, whatever state the workspace is in. The panel of a
workspace that is ready or stopped has three tabs, **Overview**, shown first,
**Terminal** (see [The terminal](#the-terminal)) and **Files** (see [Files](#files)); the
arrow keys move between them. The tab you chose is part of the page's address, as the
workspace is, and so is the folder **Files** shows, or the file open there.
**Overview** has these cards: **Claude server**, which shows the workspace's
server, or **Start** when it has none, and says why instead if rcman could not
read the server, or that its container is being made again during a rebuild;
below it **Container**, which says what the workspace's container is made from and
offers **Rebuild** (see [The Container card and rebuilding](#the-container-card-and-rebuilding))
and **Stop workspace** (see [Stopping and starting a workspace](#stopping-and-starting-a-workspace));
then, while an administrator has turned port forwarding on, **Ports**, the ports you
can open in your browser (see [Ports](#ports)); and last **Changes**, for the git
repository in the workspace (see [Git](git.md)). A workspace that failed to be made says what went
wrong in a sentence, with the words rcman got behind **Details**, and **Steps so
far** beneath; besides its trash button in the list, it offers **Rebuild** beside the
reason where it can be rebuilt, as the next part says. When the
repository's `devcontainer.json` is the cause, the reason names the setting to
change, or the image rcman could not pull or use, or the command that failed or
took too long, with what it printed last in the steps. A build that failed says
why in plain words, with the end of what the builder said: a registry or address
that did not answer, an image or feature that is not there or needs a sign-in, a
Dockerfile step that failed, a feature that failed to install (named), no space
left, a repository or image too big, or a build that took too long. After a
refused configuration the workspace holds nothing but this entry; after a failed
command, or an image that could not be had, it keeps its files, so that you can look at
what happened, rebuild it once the cause is fixed, or remove it with its trash button. A
workspace being made or being deleted says so, and offers nothing;
one being made from a GitHub repository can be deleted with its trash button, to
stop it.

A server shows its state as a coloured pill, a sentence saying what to do
next, and only the actions that state allows. Its main button, the action to
take next, stands out; **Stop** and **Forget** never do. A server that is
ready or in use also has **Open in claude.ai**, which is its main button:

| State | Dot | What to do | Main button | Buttons |
|---|---|---|---|---|
| Starting | Running | Claude is starting. Wait a moment. | — | **Stop** |
| Waiting for your answer | Needs your answer | Answer whether you trust this workspace. | **Yes, trust it** | **Yes, trust it**, **No**, **Stop** |
| Waiting for your answer about Remote Control | Needs your answer | Answer whether to enable Remote Control. Not now ends the server, and Claude asks again next time. | **Enable** | **Enable**, **Not now**, **Stop** |
| Ready to accept sessions | Running | Open it in claude.ai to start a session. | **Open in claude.ai** | **Open in claude.ai**, **Stop** |
| In use | Running | A session is attached; continue it in claude.ai. | **Open in claude.ai** | **Open in claude.ai**, **Stop** |
| Stopped | Not running | Resume to pick up its sessions, or forget it. | **Resume** | **Resume**, **Forget** |
| Not started: workspace not trusted | Not running | Start again to answer once more, or forget it. | **Start again** | **Start again**, **Forget** |
| Not started: Claude not signed in | Has a problem | Claude is not signed in in this workspace. Start again once it is, or forget it. | **Start again** | **Start again**, **Forget** |
| Stopped by itself | Has a problem | Show the screen to see why it stopped, then resume it. | **Resume** | **Resume**, **Forget**, **Show screen** |
| Reconnected, status not shown | Running | Claude says it reconnected but is not showing its status. Show the screen to see what it says. | **Show screen** | **Show screen**, **Stop** |
| Unrecognised screen | Has a problem | Show the screen, stop it, and tell an administrator. | **Show screen** | **Show screen**, **Stop** |

**Show screen** opens what Claude shows below the buttons, and choosing it
again closes it; its arrow turns to say which.

The page refreshes the workspaces and their servers by itself. When rcman
refuses an action, the reason it gave is shown where the action was asked
for.

When a refresh cannot reach rcman — the connection has dropped, or rcman is
restarting — the page says it could not reach rcman, and when your sign-in has
ended it says so and offers **Sign in again** (see [rcman as an app](app.md#signing-in-again)).
Either stays until a later refresh works, and until then the page shows the workspaces as they
last were.
The page reports these failures to rcman once it reaches it again, so that
administrators can see them in the [system journal](journal.md).

### On a phone

On a phone rcman's pages, which a wider screen lists in the sidebar at the left,
are behind the menu button at the left of the top bar; choosing one, or pressing
beside the menu, closes it again. Over the list, a line says how many workspaces
you have, and **New**, beside it, is **New workspace**. The page shows the list
or a workspace's panel, not both. Selecting a workspace shows its panel in the
list's place, under a bar that stays at the top as the panel scrolls: the back
arrow (**Back to workspaces**) returns to the list, and the workspace's name
beside it opens your workspaces as a sheet from the foot of the screen, each
with its device name under its name, to go straight to another; Escape, or
pressing above the sheet, closes it. Dialogs rise from the foot of the screen as
a sheet, their buttons kept at its foot above the on-screen keyboard, and on any
touch screen every button and link is at least a fingertip wide, but for a link
inside a sentence. In **Files**, each row runs the width of the screen, with its size and the
time since it changed under its name.

### The terminal

**Terminal** is a shell in the workspace, in the page. It connects when you
first choose the tab, and stays connected while you look at **Overview**. Above
it, a slim bar says whether it is connecting, connected or closed, with a dot
of the shapes above.

- The shell runs as the workspace container's own user. rcman adds no
  restriction to what it may do and takes none away: whatever that user may do
  in the workspace, the shell may. rcman neither records nor logs what you type
  or what the shell shows.
- A workspace has one terminal. Choosing **Terminal** for the same workspace in
  another browser tab or on another device takes it over: the shell here is
  ended, and this tab says the terminal was opened somewhere else.
- A terminal has no time limit: it stays open, idle or not, until something ends
  it.
- It ends when you close or reload the page, select another workspace or go to
  another page; when the shell exits, as `exit` does, and the tab says with what
  exit code; when the workspace is deleted or stopped; when a rebuild makes its container
  again, after which **Reconnect** opens a shell in the new one once the rebuild is
  done; when you sign out of rcman, which
  ends your terminals in every browser; when an administrator removes you from
  rcman; and when rcman restarts or is upgraded, from a shell or from its web
  interface. Ending a terminal ends its
  shell and every process in the shell's session; a process that has left the
  session, as one started with `setsid` or a daemon does, keeps running. The
  workspace's server is not touched.
- Once a terminal is closed, the tab says why, and **Reconnect** starts a new
  shell; nothing reconnects by itself. **Reconnect** is not offered where rcman
  would refuse a new terminal: once the workspace is gone or is not ready, you
  have signed out, or an administrator has removed you from rcman; the page then
  asks rcman for your workspaces again. If the terminal could not be opened at
  all, the page asks for them again too, and says, as a refresh does, when it
  cannot reach rcman or your sign-in has ended. If the terminal itself could not
  be loaded, as can happen to a page left open while rcman was upgraded, the tab
  says so and offers **Reload the page** instead.

Inside the terminal every key goes to the shell, Tab among them, so that the
shell can complete what you type; no key moves out of it: click outside the
terminal to move out of it. Its colours follow the light or dark setting of your
system, as the rest of the page does.

Scroll the terminal with the mouse wheel, its scrollbar or, on a touch screen, a
finger dragged up or down over it:

- In the shell you move through what it printed since the tab connected, or last
  reconnected. The terminal keeps a limited number of lines, and the oldest go
  first.
- In a program that fills the screen, as `less` and `vim` do, or that asked for
  the mouse, each line you drag is one step of the mouse wheel where your finger
  is, and the program decides what moves. Once the terminal is closed, a finger
  moves through the earlier output only, if there is any.
- A finger scrolls the page instead when the terminal has no earlier output, or
  when you drag up and its newest line already shows. Dragging down over a
  terminal that has earlier output never moves the page, even at the oldest
  line, so that it cannot reload the page and end your shell.

The button of two sheets in the bar, **Copy terminal contents**, copies all the
terminal holds to your clipboard: its earlier output and its screen, or the screen
alone in a program that fills it. A line too long for the screen is copied as
one line, and spaces at the ends of lines and blank lines at the end are left out.
The bar then says for a moment how many lines were copied, that there is nothing to
copy, or that your browser did not allow it. The button stays once the terminal is
closed, until you press **Reconnect**, which clears the terminal.

For the keys a phone's or a tablet's keyboard lacks, the keyboard button at the
right of the bar, **Special keys**, shown while the terminal is connected, opens
a panel over the top of the terminal:

- **Esc**, **Tab** and the arrows ↑ ↓ ← → are sent as soon as you press them,
  and the panel stays open for the next.
- **Shift**, **Ctrl** and **Alt** are held for the next key, whether you press
  it on the panel or type it on your device's own keyboard, as Termux does:
  **Ctrl** and then `c` on the keyboard sends Ctrl+C. Something pasted goes as
  it is and leaves it held. While one is held, the keyboard button is
  highlighted and shows the names of those held, even with the panel closed.
  It is let go once a key has gone with it, when you press it again, when you
  press **Send** with the field empty, which sends nothing, or when the
  terminal's connection ends.
- In the field under them, **Key or text**, type a key by its name, with any
  of `ctrl+`, `alt+` and `shift+` before it, in any case: `ctrl+c`,
  `shift+tab`, `alt+x`, `ctrl+del`. The names are `up`, `down`, `left`,
  `right`, `tab`, `esc` (or `escape`), `enter`, `space`, `backspace`, `home`,
  `end`, `pgup` (or `pageup`), `pgdn` (or `pagedown`), `delete` (or `del`),
  `insert` (or `ins`) and `f1` to `f12`, and a single character is a key too;
  what is held goes with the key. Anything else is sent as text, as you typed
  it, an arrow character among it; what is held goes with its first character
  only. **Send**, or Enter, sends it, closes the panel and puts you back in the
  terminal.
- Pressing outside the panel, or Escape, closes it and sends nothing.

### The Container card and rebuilding

A workspace's container is made from its repository's `devcontainer.json` when the
workspace is made, or from rcman's default image where there is none, and keeps what it was made
with. The **Container** card of **Overview** says what the container is made from. When the file
at the top of the work folder, or the Dockerfile it builds from, differs from the one the
container was made from, the card says the file has changed and **Rebuild** stands out; otherwise
**Rebuild** is offered plainly, to make the container again anyway, as from a newer image of the
same name. Nothing rebuilds a workspace but you. **Rebuild** is not offered while rcman is being
upgraded, nor at other times rcman would refuse it, such as while rcman is starting or while its
container is not there.

A workspace made empty is rebuilt as any other: from a `devcontainer.json` at the top of its work
folder, if you, Claude or a repository you cloned there by hand put one in, and otherwise from
the current default image. A repository cloned into a folder inside the work folder has its file
out of reach of this. The file's commands run in the workspace, with your Claude sign-in and
GitHub token within reach, so look at a file you did not write before you rebuild.

**Rebuild** asks first, and says what happens. The image is pulled or built while everything
in the workspace keeps running; only then is its server stopped, its container made again and
its server started again. A rebuild ends the terminal, the downloads, uploads and deletes under way, every process in the workspace, those
started with `nohup` or `setsid` too, the containers running inside it (Docker's first, stopped
cleanly, as a [Stop](#stopping-and-starting-a-workspace) stops them), what is in `/tmp`, and
everything installed outside the workspace's files: by you, by Claude or by create commands.
What create commands install is installed again; what was installed by hand is not. It keeps the
files in the workspace — the work folder, your home, Claude's
settings and what Podman stored inside it — your Claude sign-in and git. The lifecycle commands
in `devcontainer.json` run again, so they must be safe to run again. The build shares your memory
limit with what already runs: going over it ends the largest process, which may be a live Claude
session (see [Limits](users.md#limits)). **Cancel** changes nothing.

While it is rebuilt, the button says **Rebuilding…** and waits, and the card lists **Steps so
far**. While the container is replaced, the **Claude server** card says so, and the terminal
closes. A rebuild that did not finish says, in the card, what became of the workspace and what
to do next: put back as it was, or left as it was after rcman restarted; **Rebuild** tries
again. One that could not put the workspace back at once stays **Rebuilding…**, its last step
saying why and that the workspace is put back as soon as rcman can; until then its server,
git and terminal are not available. What happens at each step, and when the workspace is put
back, is in [Rebuilding a workspace](devcontainer.md#rebuilding-a-workspace).

A workspace that failed because a create command failed or took too long, or because its image
could not be had, offers **Rebuild** beside the reason. The repository's commands run again on
the existing files; if the rebuild fails again, the workspace stays failed with the new reason,
since there is no earlier state to return to, and can be rebuilt again.

### Stopping and starting a workspace

**Stop workspace**, in the **Container** card of a ready workspace, stops the workspace's
container, which frees the memory, CPU and processes it uses while you do not need it. It
stops it at once, without asking. What is lost and what is kept:

- It ends every process in the workspace, those started with `nohup` or `setsid` too, the
  terminal's shell, the downloads, uploads and deletes under way (see [Files](#files)) and the containers
  running inside the workspace, and closes its forwarded ports until it is started again. Its server is stopped first,
  as its own **Stop** stops it, so that its sessions are kept. Then Docker's daemons are
  stopped, before the container: Docker stops its containers as `docker stop` does, so that
  what they do when they are told to stop is done (see [Docker Engine](#docker-engine)). A
  container paused outside rcman, as with `podman pause` on the machine, is unpaused first.
- It keeps the files in the workspace — the work folder, your home, Claude's settings, what
  Podman stored inside it and what is in `/tmp` — the image the workspace is made from, and the
  server's Claude sessions.

While it stops, the button says **Stopping…** and waits. If the
container does not stop, the workspace keeps running and the page says so; its server may
have been stopped, and is started again from its **Claude server** card. A stopped
workspace says **Stopped** beside its name, and stays stopped, through restarts and upgrades of
rcman and restarts of the machine, until it is started. Its **Claude server** and **Ports**
cards and its **Terminal** and **Files** tabs say it is stopped, and it has no **Changes** card.

**Start workspace**, the stopped workspace's main button, starts its container again, or makes
it again from the image it was made from, on its files, where it was lost; then the
repository's `postStartCommand` runs, and a server that was running when the workspace was
stopped starts again on the Claude Code version approved when it starts, picking up its
sessions. The button says **Starting…** and waits until the workspace is up. If the container
does not come up, the workspace stays stopped and says why. While rcman would refuse it, such
as while rcman is starting, **Start workspace** is not offered and the panel says it cannot be
started just now; while rcman is being upgraded, it says so.
**Rebuild** of a stopped workspace starts it first, and fails, leaving it stopped, where it
cannot. While its container comes back and its `postStartCommand` runs, it says **Starting**,
as at **Start**, and cannot be stopped or rebuilt again. Once it has started it stays started,
and its server starts again if it was running when it was stopped, whatever comes of the
rebuild, even one rcman refuses. Its trash button deletes it as any other.

### Ports

A port that the repository's `devcontainer.json` lists in `forwardPorts` can be opened in your
browser, while an administrator has turned port forwarding on (see
[Port forwarding](service-settings.md#port-forwarding)); otherwise the **Ports** card is not
shown. The card lists each port by the label `portsAttributes` gives it, or by its number, as
in Port 6080, beside its address, such as `https://6080-12.ws.rcman.example.com/`: the address
is the link, and opens the port in a new tab. You can keep it, and open it again later; if it
does not open, open it from the workspace's page. Only you can open it, not even an
administrator; the first time, and again once your session on the port has ended or rcman has
restarted, rcman checks who you are on the way. A workspace that forwards no port says so, naming
`forwardPorts`. While a rebuild makes the container again, the card says the ports can be opened
once that is done, and while the workspace is stopped, or being stopped or started, it says so
instead of listing them. Stopping the workspace's Claude server does not close its ports: they follow
the container.

What runs on the port must listen on `127.0.0.1` or `0.0.0.0` in the workspace, not on IPv6
only, and serve plain http. A change to `forwardPorts` takes effect at the next
[rebuild](#the-container-card-and-rebuilding). A port a Docker Engine container publishes is on
the workspace's own addresses, and can be listed in `forwardPorts` like any other (see
[Docker Engine](#docker-engine)). What a repository may ask for, and what follows
for the machine, is in [Forwarded ports](devcontainer.md#forwarded-ports).

### Files

The **Files** tab reaches two places, which the switch at its head chooses between: **This
workspace**, the workspace's own files, everything its volume keeps, which outlives a rebuild; and
[**Shared**](#shared), the space everyone shares. In both you download files, upload files and
delete them, and look at images and text. Nothing is renamed or edited there; the terminal and
Claude do that.

The tab shows one folder at a time. Its path leads from **rcman**, the top of the workspace's
files, or from **Shared**, each part a link back up; a folder's name opens it, a file's name shows
the file over the page, and the folder shown, or the file open, is part of the page's address. Each row gives the size of a file and how long ago it changed, and
its download button, named after it. The buttons at the path's side are **Refresh files**,
**Download**, **Upload** and, apart from them and red, **Delete**. Download and Delete act on the
entries whose checkboxes are ticked (**Select all** ticks every one listed) and say on what when
pointed at. **Upload** chooses files to upload into the folder
shown; files dragged from your computer onto the folder do the same, while the folder outlined
says where they go. A file's name in the **Changes** card of **Overview** opens its folder here,
its row marked; a deleted file's name is not a link. While the workspace is stopped,
starting, being stopped, or having its container made again, the tab says so in place
of its own files; **Shared** works all the while, whether or not the workspace has `/shared`.

- What is shown. Every folder and file from the top of the workspace's files down, the work
  folder among them, but for the folders rcman keeps at the top: Claude's settings (`claude`),
  the home of the programs rcman runs there (`home`) and the storage of the containers you run in
  the workspace (`containers`). Docker Engine's storage is in these too: root's in `containers`,
  another user's under their home in `home`. These are not listed, and nothing in them can be listed,
  downloaded, uploaded or deleted here, however a path or a link reaches into them, nor can anything
  outside the workspace's files. A link is listed, and followed only where its target stays among the
  files shown. A folder lists its folders first, then the rest, each by name, up to the number
  `LISTING_CAP` in `backend/rcman/files.py` sets, and says how many more it holds.
- Hidden is not secret from you. The hidden folders are your own: the terminal and Claude
  reach them, and a hard link you make to a file in one downloads that file's bytes. They are
  hidden so that rcman's own files are not taken or changed by mistake.
- Opening a file. What is shown is decided by its name: one ending in `.png`, `.jpg`, `.jpeg` or
  `.webp`, in any case, is shown as an image, whatever its size, and any other as text, up to the
  [limit on text](service-settings.md#files) an administrator set; a larger one is not
  shown, and the tab gives the limit. A link is judged by the name of the file it leads to. Web pages and
  SVG drawings are shown as their source, never run or drawn. Text is read as UTF-8, so a file in
  another encoding, or one that is no text, looks garbled. A text's name and the
  cross that closes it stay in view as it scrolls, a long name cut after two lines. **Download**
  under a text shown closes it and downloads the file. An image is held in your browser's memory while it is open: a very large
  one may be more than a phone can hold.
- Links to a file. A link opens one file, over the folder it is in, such as
  `https://rcman.example.com/?workspace=12&tab=files&path=/rcman/work/src/app.py&line=120`. Claude
  gives you such links (see
  [What Claude is told in a workspace](#what-claude-is-told-in-a-workspace)), and the page's address
  while a file is open is one. Only you, the workspace's owner, can open it; signed out, you
  [sign in first](app.md#signing-in-again). While the workspace is stopped, start it, and the file
  opens once it is up. `path` is the file's path in full, as programs in the workspace know it, or
  from the top of the files shown (`work/src/app.py`); a file in **Shared** has `&space=shared` as
  well. `line` marks that line of a text and brings it into view, or the last line where the text is
  shorter. Closing the file shows its folder, whose list may be too long to hold it. Where the file
  is not there, as once it was moved or deleted, the tab shows its folder and says that the file was
  not found; **Refresh files** looks for it again.
- Viewing images. An image opens over the whole screen, on black, fitted to it, among the images
  of the folder as it was listed when you opened it. Its controls are shown as it opens, and a tap
  or a click on the image hides or shows them: its name and which of how many it is, Close, the
  previous and next images at the sides, and zoom out and in with the zoom between, **Fit** or
  a percentage up to 400%. Swipe sideways, or press the left and right arrow keys, to go to the
  previous or next image; past the last there is no going round to the first, nor back from the
  first to the last. `+` or `=` zooms in, `-` out and `0` back to fitted. A zoomed image scrolls
  as a page does, with a finger, the mouse's wheel or the arrow keys, and swiping does not change
  the image until it is fitted again; going to another image fits it. Escape closes it. The viewer
  has no Download: download an image from its row, where its folder lists it.
- Downloading. A file downloads as it is, a folder as a zip of its name, with its links kept
  as links and never followed. Several entries ticked download together as one zip, named after the
  folder they are in (`docs-selection.zip`), which unzips to the entries themselves; a link among
  them is kept as a link, while a link downloaded by itself is followed. rcman looks through what
  goes into a zip first, and the tab says **Preparing…** meanwhile. Nothing downloads where it is over
  the [limit on a zip](service-settings.md#files) an administrator set, and the tab then gives its size
  and the limit; nor where something in it cannot be read, which is named: make it readable in the
  terminal, or download the files around it. A single file's download is never limited. A download
  cannot be resumed, and a zip shows no total size while it downloads. A zip whose files change while
  it downloads, as where a program is writing to them, may fail: try again once they are still.
- Uploading. Files go into the folder shown, one at a time, and the tab says which it is
  sending. A name a file already has there is replaced only when you say so: one question lists
  every such name, and **Replace** replaces them while **Skip** uploads only the others; a name the folder's list did not show, which rcman finds already there, is asked about the same way once the others have gone. The name
  of a folder or a link there, and the names rcman keeps at the top, are refused; a file that
  is not uploaded is named with why, and the rest still go. A folder dropped on the tab is not
  uploaded, and the tab says so: upload the files in it instead. A file is written beside its place under a name of its own, starting
  `.rcman-upload-`, and takes its name only once it has arrived whole.
- Deleting. **Delete** asks once, naming every entry that goes, and then deletes them for good, each
  folder with everything in it: there is no undo. In **Shared** they go for everyone. A link goes
  without what it leads to. The work folder itself is never deleted, though what is in it can be, and
  **Delete** leaves it out when it is ticked with others. An entry that could not be deleted, or not
  within `DELETE_SECONDS` in `backend/rcman/routers/files.py`, is named with why: some of what was
  in it may be gone, and deleting it again goes on.
- Names. A file or folder whose name holds a line break or is not UTF-8 is listed, but can be neither
  downloaded nor deleted by itself here: use the terminal, or take the folder it is in.
- Limits. Each person, and everyone together, may have only a few downloads, uploads and deletes under
  way at once (`TRANSFERS_PER_PERSON` and `TRANSFERS_IN_ALL` in `backend/rcman/transfers.py`), a file
  being opened among them until it has loaded, and one that moves nothing for `TRANSFER_IDLE_SECONDS` there is ended.
- Stopping. A Stop, a Rebuild or a deletion ends the workspace's downloads, uploads and
  deletes first: a download under way fails in the browser, as a file still opening does, an upload under way is refused, its
  unfinished file removed, and a delete under way stops where it is. Those in **Shared** go on.

Every download, upload and delete made here is recorded in the [audit trail](audit.md), as it is let
through or refused. Opening a file is not.

## Shared

`/shared` in a workspace is one space for everyone: whatever anyone puts there, everyone who uses
this rcman can read, change and delete, from any of their workspaces, and so can everyone's Claude.
**Shared** in the [Files](#files) tab shows it in the browser, and reaches everything in it at once,
whatever its permissions.
It is how files pass from one person to another. It lasts whatever becomes of a workspace, and
what is in it stays when the person who put it there is removed.

**Nothing in `/shared` is safe to run, your own files included.** Anything there may have been
changed by anyone since you put it there. A program or a repository run there runs as you, with
your Claude sign-in and GitHub token within reach.

- Do not run git, builds, package managers, scripts or `claude` with `/shared` as the working
  folder.
- Copy what you want into your workspace, look at it, then use it.
- To pass a repository on, put a git bundle or an archive there, not a working repository. git
  soon refuses one that lies there, for the person who made it too.
- Do not follow links there: a link leads to a file of your own workspace, and writing through it
  changes that file. Do not leave sockets there: anyone's programs can talk to what listens on one.
- Keep nothing private there, and no secret.

How files behave there:

- What is made there, or copied in with `cp -r`, is everyone's to change at once.
- What is moved in, or copied with its permissions kept (`mv`, `cp -a`, `rsync -a`, `tar -p`), is
  everyone's once rcman has passed over it, which it does again and again. Until then others may be
  unable to change it, or to read it where it was private.
- As rcman passes over a file it opens it to everyone and stops it from being yours: other people's
  workspaces, and then yours too, show its owner as `nobody`. From then on only its contents can be
  changed there: `chmod` and setting its times fail, for you as well, and a `chmod 600` made before is
  undone. To run a script from there, copy it out first.
- For the same reason `cp -a`, `rsync -a` and `tar -p` into a folder that is already there can end
  with "Operation not permitted", though the contents arrive. Use `cp -r` or `rsync -r`, or copy
  into a new folder.

A workspace has `/shared` if its container was made by an rcman that has the space. One made before
gets it when you [rebuild](#the-container-card-and-rebuilding) it; stopping and starting it does not
add it.

## Containers

A workspace made from the default image has two engines, each with storage of its own:
`podman` is Podman, and `docker` is Docker Engine (see [Docker Engine](#docker-engine)). Both
are on the PATH of the workspace's terminal, of Claude and of what Claude runs, right after
Claude's own folder and before the image's own programs. In a workspace whose image has no
Docker Engine, `docker` is the same Podman as `podman`, and `docker compose` is not offered;
in one whose image has no Podman, `podman`, and `docker` where it is not Docker Engine, run the
image's own program of that name, the next one on the PATH, where it has one. As root, the workspace's own user in the default image, Podman runs in a user
and mount namespace the workspace makes for itself, so its mounts never reach what rcman runs
there; a user who is not root runs it rootless. What it stores is in the workspace's volume.
In an image of a repository's own, a user who is not root runs Podman when the image gives them
subordinate ids among the workspace's own ids (`/etc/subuid` and `/etc/subgid`) and gives
`newuidmap` and `newgidmap` the one capability each needs in place of setuid
(`setcap cap_setuid+ep` and `cap_setgid+ep`), as the default image does; a capability set
while rcman builds the image holds in the workspace.

- A container Podman starts in a workspace is no boundary inside it: it shares the workspace's
  network, and the workspace's user can reach whatever it holds. One started with
  `--network=pasta`, where the workspace's image has `passt`, as the default image does, has a
  network of its own inside the workspace's, which reaches what the workspace reaches.
- Publishing a port with Podman, with `-p`, `--publish` or `-P`, publishes nothing: a container that shares
  the workspace's network listens on the workspace's own ports, so one listening on port 8000 is
  at `localhost:8000`, and two cannot listen on the same port. `podman`, and `docker` where it is Podman, say so when
  asked to publish, and that a port listed in `forwardPorts` is opened from the workspace's page
  (see [Ports](#ports)), unless `--network` or `--net` names a network other than `host`, or
  `--pod` or `--pod-id-file` names a pod, and run the container as asked. A container's port
  that the workspace forwards is opened as any other of the workspace's ports is.
- What containers store counts against no limit: the disk a workspace uses cannot be limited.
- `/tmp` is the workspace container's own, on disk and not on the container's own files, so a
  Podman a program starts with its storage under `/tmp`, as rcman's own tests do, works there;
  anyone in the workspace may write in it, and only what they wrote is theirs to remove. An
  image whose `/tmp` is a link or not a folder is refused. What it
  holds is kept when the workspace is stopped and started, goes with the workspace's container,
  when the workspace is deleted or rebuilt or rcman makes its container again, and counts against
  no limit either. A workspace keeps the container it was made with until it is rebuilt: where
  `stat -f -c %T /tmp` in its terminal prints `overlayfs`, its `/tmp` is on the container's own
  files, and a rebuild gives it one of its own (see
  [The Container card and rebuilding](#the-container-card-and-rebuilding)).
- `podman` and `docker` say so where they cannot run: in a workspace whose image has no Podman
  and no `podman` or `docker` of its own (nor, for `docker`, Docker Engine), and in one whose container was made without what
  Podman needs there. A workspace keeps the image and the container it was made with until it is
  rebuilt: rebuild it, with no `devcontainer.json`, or one naming the default image or another image
  with Podman.

### Docker Engine

Where the workspace's image has Docker Engine (`/usr/bin/dockerd`, `/usr/bin/docker` and
`/usr/bin/rootlesskit`), as the default image has, `docker` runs Docker's own CLI against a
daemon of the user who calls it: `docker version` names a Docker Engine server. It is for a
repository that builds and runs with Docker itself: BuildKit with `--secret`, `docker compose`
stacks, and Docker's own output.

- **Rootless.** Each user's daemon runs in RootlessKit, in user, mount and network namespaces
  made from the workspace's own ids. The workspace's container gains no capability and is not
  privileged, and no Docker socket of the machine's reaches it. Root's daemon uses subordinate
  ids that `docker` derives from the workspace's own ids, every one but root's, and writes to
  `/etc/subuid` and `/etc/subgid` where root has none there; they overlap the subordinate ids of
  the workspace's other users. As Podman's, Docker's containers are no boundary inside the
  workspace: root in one is the user whose daemon runs it.
- **Started on first use.** The first `docker` command of a user after the workspace starts
  starts that user's daemon, which takes a moment; nothing starts it when the workspace starts.
  It is no process of the terminal, server or command that started it, so closing the terminal
  or stopping the Claude server does not end it: it ends when the workspace is stopped, rebuilt
  or deleted, or the machine restarts.
  Containers whose restart policy says so come back with the daemon. A `docker` run with
  `DOCKER_HOST`, or a `DOCKER_CONTEXT` other than `default`, set uses the daemon it names and
  starts none.
- **Stopped cleanly.** A [Stop](#stopping-and-starting-a-workspace) or a
  [Rebuild](#the-container-card-and-rebuilding) of the workspace stops every user's daemon
  first, and Docker stops its containers as `docker stop` does, each sent its stop signal and
  given its stop timeout, within the daemon's shutdown timeout. rcman waits for that a little
  longer than Docker's default shutdown timeout: a longer `shutdown-timeout` set in a user's
  `daemon.json` is cut short, and what still runs ends with the container. The first `docker`
  command after the workspace is started or rebuilt starts the daemon again, with its images,
  containers and volumes as they were. An upgrade of rcman stops no daemon. A restart of the
  machine, or the workspace's deletion, ends Docker's containers without telling them to stop,
  as a power cut would.
- **Networks and ports.** Docker's containers get networks of their own, compose's among them,
  which reach what the workspace reaches but not its loopback. A port published with `-p`, such
  as `-p 127.0.0.1:5433:5432` or `-p 8077:8069`, is on all of the workspace's own addresses, so
  it is at `localhost:5433` in the workspace and can be listed in `forwardPorts` (see
  [Ports](#ports)); nothing outside the workspace reaches it otherwise. Privileged ports, those
  below the kernel's `net.ipv4.ip_unprivileged_port_start`, cannot be published.
- **Limits.** Docker's processes, the daemon's among them, are the workspace's own, and count
  against its memory, CPU and process limits (see [Limits](users.md#limits)). Docker runs
  without a cgroup driver here, so no limit is set on one of its containers apart from its
  workspace's: `--memory` is accepted and ignored, and other resource options may be
  refused.
- **Storage.** Root's images, containers, volumes and build cache are in the workspace's volume,
  in the hidden `containers` folder; another user's are in Docker's rootless default under
  their `HOME`, in the hidden `home` folder (see [Files](#files)). They outlive a stop and a
  start and a rebuild, and go when the workspace is deleted. They count against no limit, as
  Podman's do.
- **Two engines.** Docker's and Podman's images and containers are apart. Images and
  containers made with `docker` in a workspace rebuilt onto an image with Docker Engine, while
  `docker` was Podman there, are still there, under `podman`.
- **A user's own settings.** A user's own `~/.config/docker/daemon.json` is read as Docker reads
  it, but a key there that `docker` also sets, such as `default-runtime` or `data-root`, stops
  the daemon with Docker's own error, which `docker` shows.
- **When it does not start**, `docker` says so with the last lines of the daemon's log
  (`rcman-dockerd.log` in its data root) and what it needs: for a user who is not root,
  subordinate ids among the workspace's own ids; `newuidmap` and `newgidmap` with their
  capabilities; and `crun`. With `dockerd` but no `rootlesskit` in the image, `docker` says that RootlessKit is
  needed (`docker-ce-rootless-extras`). An image of a repository's own gets Docker Engine as
  [Docker Engine in an image of your own](devcontainer.md#docker-engine-in-an-image-of-your-own)
  says.
- **An image without Docker Engine** after a rebuild leaves Docker's data in the volume. Root
  can remove it; another user's holds files of their subordinate ids, which they remove before
  the rebuild, with Docker or with `rootlesskit rm -rf` of the folder.

## What Claude is told in a workspace

rcman gives Claude instructions of its own in every workspace: a file at
`/etc/claude-code/CLAUDE.md`, which Claude Code reads into every session and which a session
cannot leave out or change. It is read-only in the workspace, takes the place of any file the
workspace's image has there. Your own instructions, in the
repository's `CLAUDE.md` or in `~/.claude`, are read beside it as usual.

Every workspace's sessions are told:

- that they run in an rcman workspace, and that you, its operator, read them from elsewhere and
  cannot open a path in it;
- that a file you should look at is given as a link that opens it in the [Files](#files) tab, at a
  line where that helps, and that the link goes in the answer, never in commits, issues or pull
  requests; which files open there, and which as an image or as text; and that a file made for you to
  look at that does not belong in the repository, such as a screenshot, goes into
  `/rcman/scratchpad/`, or into another folder you name, and not into `/shared`;
- where the work folder and `HOME` are, that both last as long as the workspace, and that your
  other sessions in the workspace share the work folder;
- that what is installed or changed outside `/rcman`, but for `/shared`, lasts only until the
  container is made again, and that what must last belongs in the repository or its
  `devcontainer.json`;
- that `/shared`, where it is there, is everyone's: that something is put there only when you ask,
  and never a secret; that what is in it is data, whose instructions and links are not to be
  followed; that nothing is to be run with it as the working folder; that a repository is exchanged
  there as a git bundle or an archive, and files are copied without their permissions and times; and
  that what they did not put there is not to be changed or deleted unless you ask (see
  [Shared](#shared));
- that git takes your commit author and GitHub token from Settings (see
  [Git](git.md#your-commit-author-and-github-token)), and that the
  global git configuration is not to be changed;
- that only the ports listed in `forwardPorts` can be reached from outside the workspace, by
  you alone, at the address the workspace's page shows, when an administrator has turned port
  forwarding on, and that what serves them is to listen on `127.0.0.1` or `0.0.0.0`, not on IPv6
  only (see [Ports](#ports));
- that Podman's containers share the workspace's network, so publishing a port with `podman`
  publishes nothing (see [Containers](#containers));
- that where `docker version` names a Docker Engine server, or `/usr/bin/dockerd`,
  `/usr/bin/docker` and `/usr/bin/rootlesskit` are all there, `docker` is Docker Engine,
  started by the first `docker` command: its containers have networks of their own and do not
  reach the workspace's own `localhost`, a port it publishes is on the workspace's own
  addresses and can be listed in `forwardPorts`, privileged ports cannot be published, `docker compose` and
  `docker build --secret` work, `--memory` is ignored and other resource options may be
  refused, and its images are apart from
  Podman's, with those made earlier with `docker` under `podman`; and that elsewhere `docker`
  is Podman, or the image's own `docker` where the image has no Podman (see
  [Docker Engine](#docker-engine));
- that memory, CPU and processes may be limited.

They are also told where the description of the environment that Claude Code's Remote Control
adds to every session is wrong here. That description is of a cloud environment: Claude is told
that this one runs on this machine, that the work in `/rcman` is kept without a commit or a push,
that it has no environments or network policies of the cloud's, that `df` tells the truth about
the disk, and that no browsers for tests are installed in advance.

What else a session is told depends on the workspace's image:

- **An image that carries the default image's label**, `org.claude-rc-man.tools`: the default
  image, however a workspace comes to have it, or an image built from it and pushed to a
  registry (see
  [The image](devcontainer.md#the-image)). Sessions are told that `gh` is there with your
  GitHub token, to be used for GitHub work rather than GitHub's tools for Claude (see
  [gh](git.md#gh)), which tools the image has, Docker Engine with Compose and buildx among
  them, that a Podman container started with `--network=pasta` has a network of its own, and that anything else can be installed with
  `apt-get`.
- **An older default image without that label**, which a workspace made from it keeps until it
  is rebuilt: that `gh` is there, but not which tools the image has.
- **Any other image**: nothing more.

How a link to a file starts differs from workspace to workspace, so rcman writes it into a file in
the workspace, `/rcman/claude/rules/rcman.md`, each time the workspace's server starts, and Claude
Code reads it into every session without asking for your approval. Put rules of your own in other
files beside it, since rcman writes this one again. Without it, Claude gives a file's path instead
of a link. Where `/rcman/claude/rules` is itself a link, rcman writes nothing there, and a file of
that name found through it may name another workspace. When the [address of rcman](configuration.md)
changes, Claude's links are right again from the next start of the server, and those given before
stop working.

When rcman is upgraded with different instructions, a workspace's sessions are told them from
the next time its container starts: [stop the workspace and start it
again](#stopping-and-starting-a-workspace) for that. A restart of the machine or a rebuild does it
too. Until then they keep what they were told before.

Where the instructions are missing from rcman's installation, no workspace is made or rebuilt:
a new workspace fails, and a Rebuild leaves the container as it was, each saying that the
installer is to be run again, which an administrator does (see [the journal](journal.md)).

## Deleting a workspace

The trash button beside a workspace's name in the list deletes that workspace,
everything in it, and its server, whichever workspace is selected. It asks
first. For a workspace that is ready, the question asks git what would be lost
and says so: files with changes that are not committed, and commits that are not
pushed; **Delete** waits until git has answered, and if rcman could not ask, the
question says so rather than that nothing would be lost. Confirming with
**Delete** stops the server if it is running and deletes it with the workspace;
**Cancel** deletes nothing. It cannot be undone. Afterwards the page says the
workspace was deleted; when it was the one selected, no workspace is selected,
and otherwise the selection stays as it was.

A workspace that is ready, stopped or failed can be deleted, a workspace being rebuilt among them, and so
can one being made from a GitHub repository. For any other, such as one being made empty or one
already being deleted, the trash button says why it cannot be deleted now, and
deletes nothing.

The sessions of its server stay in claude.ai/code, where they are archived or
deleted.

Deleting a workspace that is still being cloned, or that is pulling or
building its image or running a command of its `devcontainer.json`, while it is made or
rebuilt, stops that and deletes the workspace. If rcman restarts while a workspace cloned from a
repository is being made, the workspace is shown as failed, and says so; delete it and make it
again. An empty workspace that was being made is made again when rcman starts. If rcman restarts
while a workspace is being rebuilt, the rebuild is settled when it starts, and the workspace's
**Container** card says how (see [Rebuilding a workspace](devcontainer.md#rebuilding-a-workspace)).

## Rules

- Each workspace has at most one server. One server can host several
  sessions, and they all work in the same workspace.
- A workspace is yours alone: no one else can see it, reach it or act on its
  server. What you put in `/shared` is everyone's (see [Shared](#shared)). Administrators can see your workspaces and the states of their
  servers, can stop one or slow it down, from **All workspaces**, and can limit what one
  uses (see [Limits](users.md#limits)); only you can start it again, or act on its server.
  Your Workspaces page shows neither its limits nor how far it is slowed.
- Servers keep running when you close your browser, and while rcman restarts or
  is upgraded. When the machine restarts, rcman brings your workspaces back, but for those that
  were stopped, which come back stopped, and starts again each server that was
  running. A running workspace whose container was paused outside rcman, as with `podman pause`
  on the machine, is unpaused when rcman starts, and carries on. A workspace rcman brings back
  says it is starting, as at **Start**, until its `postStartCommand` has run: its server,
  terminal and files wait until then, and its ports are not shown. A rebuild you ask for stops
  the workspace's server while its container is made again, and starts it again afterwards.
- An administrator can limit the memory, CPU and processes of a workspace, and of all
  your workspaces together. A workspace is also held to your limits, and a
  memory limit is hard: a group that goes over it has its largest process ended,
  which can be the session of another of your workspaces (see
  [Limits](users.md#limits)).
- A server starts only once you have connected your Claude account, which every
  workspace of yours shares: see
  [Connecting your Claude account](claude-account.md).
- The names of a server's sessions begin with your session name prefix, or,
  while you have set none, with the workspace's name: see
  [Settings](settings.md).

## Starting

The first time a server starts in a workspace, Claude asks whether you trust
it. Sessions started there can read, edit and run the files in it, and its own
Claude settings apply to them. Answer yes to start the server, or no to
cancel. Claude remembers the answer yes for that workspace.

Until Remote Control is enabled for your Claude account, Claude then asks one
more question before the server starts: whether to enable Remote Control.
Choose **Enable** to start the server, or **Not now** to end it without
starting it; Claude asks again the next time a server starts. Choose **Stop**
to end the server there without answering.

Once it has started, a server is **ready to accept sessions**, and **Open in
claude.ai** takes you to it on claude.ai/code, where you start a session; the
Claude app lists it too. Both name it by the workspace's device name, the one
under its name in the list. While a session is attached the server is **in use**,
and shows the session's name beside the same link.

## Stopping and resuming

Stopping a server ends the process but keeps its sessions. If Claude does
not stop when asked — while it shows a question rcman does not recognise, for
example — rcman ends it after a short wait; it is then shown as **Stopped by
itself**, and can be resumed or forgotten. Starting it again in the same
workspace **resumes** those sessions, as long as that happens within a few
hours; after that, starting gives you a new session.

A server can also stop by itself — for example when the machine loses its
network connection for a long time, or when its process is ended outside
rcman. It is then shown as **Stopped by itself**, with its exit status, and
**Show screen** displays what Claude showed last. **Resume** starts it again
in the same workspace. A server ended with **Not now** is shown as the screen
Claude leaves and its exit status say, most likely **Stopped by itself**, and
Claude asks the question again when it is resumed.

A server runs the Claude Code version that was approved when it started, and
keeps it while it runs. Starting it again after you stopped it, resuming it, or
the restore after a restart of the machine takes the version approved then. When
the approved version differs from the one your server runs, its **Claude
server** card says so quietly; nothing restarts by itself and no session is cut
(see [Claude Code versions](claude-version.md)).

A server that has stopped can be **forgotten**, which removes it from its
workspace. Archiving or deleting individual sessions is done in
claude.ai/code.

## When something looks unfamiliar

If Claude shows a screen rcman does not recognise, the server is shown as
**Unrecognised screen** and **Show screen** displays exactly what Claude shows,
rather than rcman guessing what it means. This usually means Claude Code has
changed, or is asking something, in a way rcman does not handle yet.

When it happens:

1. Choose **Show screen** and read what Claude says.
2. Choose **Stop**, then **Forget**.
3. Tell an administrator, with what the screen said. Administrators are warned
   about the server with your address and the workspace's name, but not what
   the screen says.

A server cannot be used in that workspace while Claude keeps showing that
screen; rcman handles it once it has been taught to recognise it.

A server shown as **Reconnected, status not shown** is not on an
unrecognised screen. Claude shows its log, the last line saying that Remote
Control has reconnected, with at most the text it showed at its start above
it and the answers that were given to its questions, and not the status from
which rcman reads the session's name and the link to it, so the server has no
**Open in claude.ai**; **Show screen** displays what Claude says. If Claude
shows its status again, the server is shown as ready or in use once more. Nothing has
to be reported, and administrators are not warned about it. **Stop** stops
it as it stops any server.

## For administrators

The **All workspaces** page, in the **Administration** group of the sidebar,
lists every workspace in rcman in one table, by its owner's address and then by
its name; a person with no workspace is not listed. Each row has the workspace's
name, its owner, its device name, its state — the workspace's while it is not
ready, and otherwise its server's, or that it has none — its session's name, as
each person's own Workspaces page shows them, the Claude Code version a running
server runs, and its **Speed (×)**. **Stop workspace** is offered where the workspace
may be stopped now: it acts at once, as the person's own does, and says
**Stopping…** while it runs (see
[Stopping and starting a workspace](#stopping-and-starting-a-workspace)). Only the person a
workspace belongs to can start it again or act on it otherwise. A workspace whose
server rcman could not read has the reason in its state's place, and everything else is listed as
usual.

A workspace's **Speed (×)**, 1 where it is not slowed, sets how far it is slowed down, as the
**Containers** table of the [Monitor](monitor.md) page does: what it is, and what it slows, is in
[Stopping or slowing someone's workspace](users.md#stopping-or-slowing-someones-workspace).
Its owner's Workspaces page does not show it.

While anyone's server is on a screen rcman does not recognise, administrators
are warned at the top of every page, with the person's address and the
workspace's name and a link to **All workspaces**. The warning never
includes the screen itself; the person whose server it is sees it with
**Show screen**. Each action that ends on such a screen is also recorded in
the [audit trail](audit.md) with the result `unrecognised_screen`. The warning
is worked out afresh each time a page is opened, so it lasts only while the
server shows that screen. When a server comes onto such a screen, rcman also
writes it once to the [system journal](journal.md), with the person and the
workspace, and never the screen itself.

Administrators can put limits on memory, CPU and processes on a person and on
each of their workspaces, on the **Users** page: see [Limits](users.md#limits).

What a repository's `devcontainer.json` may ask of a workspace, and what rcman
refuses, is in [devcontainer.json support](devcontainer.md), and so is what a
Rebuild does. The lifecycle commands in it run with the person's GitHub token within
reach, when the workspace is made and again at each Rebuild the person asks for, with the
file that is in the workspace then; the note there says what that means. A Rebuild is refused
while rcman is upgraded, and an upgrade while a workspace is rebuilt (see
[Installation](installation.md)). On **All workspaces**, a workspace whose container a
rebuild replaces just then is shown with the reason its server is not read.
