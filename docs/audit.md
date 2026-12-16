# Audit trail

rcman records every request that changes something: who made it, what they did,
to what, and whether it worked; when a **Terminal** tab opens and closes; each download from a
**Files** tab; and, for a workspace's [forwarded ports](installation.md#forwarded-ports), each way in handed out, each
session begun and each WebSocket opened and closed. Other requests that only read are not
recorded. Administrators read the trail on the
**Audit trail** page in rcman, in the **Administration** group of the sidebar,
newest first. The page says each action in plain words, with its code as the
cell's tooltip, shows dates in UTC, and marks a request that failed with the
word *Failed* and its error code. On a phone each event is a row of a list: the
action and how it ended, under it who did it and to what, and then when.

Each event is also written to the [system journal](journal.md) as one line of
JSON, so it can be read with `journalctl` on the server.

The journal also holds two kinds of line that are not in the audit trail: the
errors people's pages report, and output rcman does not recognise; both are
described in [The system journal](journal.md). A page sends each report as a
request of its own, `POST /api/client-errors`, which is not recorded because it
changes nothing: a page's report of a failure rcman could not see, written to the journal only.
Before several files download together, the page sends a request of its own, to
`POST /api/workspaces/{workspace}/files/download/check` for a workspace and to
`POST /api/shared/files/download/check` for the shared space. It is not recorded, because
it only checks whether what was chosen may be downloaded; the download itself is recorded.

**Opening a file in a Files tab is not recorded, and what is opened reaches the person's
computer.** So the following can leave a workspace or the shared space with no row here: a file
within the [limit on text](service-settings.md#files), and an image of any size. What counts as an
image is the file's name alone, so any file, whatever it holds, that someone renames or copies to a
name ending as an image's does can leave so too, whole and whatever its size. Which names those are
is in [Files](workspaces.md#files).

Nor are the requests a forwarded port's pages make of the app in the workspace recorded one by one:
plain proxied HTTP to a forwarded port is not recorded request by request, since it is the
app's own traffic, as many requests as its pages make; who was let in to the port, and every
WebSocket to it, are. Nor are the forwarding server's own answers that change nothing:
whether it answers at all, Caddy's question whether it may get a certificate for a port's
address, and its refusal of a request for what is no port's.

## What is recorded

| Action | Recorded when someone | Target |
|---|---|---|
| `workspace.create` | makes a workspace (see [Workspaces](workspaces.md)) | the workspace's name |
| `workspace.delete` | deletes a workspace, with everything in it and its server | the workspace's name |
| `workspace.rebuild` | asks for a workspace to be rebuilt on its volume from its devcontainer.json (see [Workspaces](workspaces.md)) | the workspace's name |
| `workspace.stop` | stops a workspace's container, keeping its files; an administrator stopping another person's workspace is recorded as themselves | the workspace's name; for an administrator's Stop of another person's, its owner's address and its name (`owner@example.com/name`) |
| `workspace.start` | starts a stopped workspace | the workspace's name |
| `workspace.pause` | pauses a workspace's container, freezing what runs in it; an administrator pausing another person's workspace is recorded as themselves | as for `workspace.stop` |
| `workspace.resume` | resumes a paused workspace; an administrator resuming another person's workspace is recorded as themselves | as for `workspace.stop` |
| `workspace.files.download` | downloads a file of a workspace's as it is, or a folder of a workspace's as a zip (see [Files](workspaces.md#files)); recorded once, as the download is let through or refused, so the row does not say every byte arrived. A file opened in the page is not recorded | the workspace's name, a slash and the path; for several entries downloaded together, the workspace's name, the folder's path and their names as a JSON list (`alpha/work/docs: ["a.txt", "b"]`), the first `AUDITED_NAMES` (`backend/rcman/routers/files.py`) of them and how many more there were |
| `workspace.files.upload` | uploads a file into a folder of a workspace's, or replaces a file there (see [Files](workspaces.md#files)); recorded once, as the upload is let through or refused, so the row does not say every byte arrived | the workspace's name, a slash and the file's path |
| `workspace.files.delete` | deletes files and folders chosen in a folder of a workspace's, for good (see [Files](workspaces.md#files)); recorded once, as the delete is let through, before anything is deleted, or refused, so the row does not say everything went. What is deleted in a terminal, by Claude or by a program is not recorded | as for several entries downloaded together |
| `shared.files.download` | downloads from the [shared space](workspaces.md#shared), as from a workspace; a file opened in the page is not recorded | as for `workspace.files.download`, with `shared` for the workspace's name |
| `shared.files.upload` | uploads a file into the shared space, or replaces one there, as in a workspace | as for `workspace.files.upload`, with `shared` for the workspace's name |
| `shared.files.delete` | deletes files and folders of the shared space, for everyone, as in a workspace; what is deleted in `/shared` from a workspace is not recorded | as for `workspace.files.delete`, with `shared` for the workspace's name |
| `server.start` | starts a workspace's server | the workspace's name |
| `server.resume` | resumes a server that stopped | the workspace's name |
| `server.stop` | stops a server | the workspace's name |
| `server.forget` | removes a stopped server from their list | the workspace's name |
| `server.confirm` | answers a question a server asks | the workspace's name |
| `me.sign_out` | signs out of rcman, keeping their running servers or stopping them first | none |
| `settings.update` | changes their settings (see [Settings](settings.md)) | the settings they sent, as JSON; none when they were refused |
| `person.add` | adds a person (administrators; see [Adding and removing people](users.md)) | the person's address |
| `person.delete` | removes a person, with all their workspaces (administrators) | the person's address |
| `person.limits` | sets the limits on what a person's workspaces may use together (administrators) | the person's address and the limits set: `memory`, `cpu` and `pids`, each `none` for no limit |
| `workspace.limits` | sets the limits on one workspace (administrators) | the person's address, a slash and the workspace's name, then the limits set as above |
| `monitor.settings` | saves the monitoring settings on the **Service settings** page, or the two intervals under **Intervals** on the **Monitor** page (administrators; see [Monitoring](service-settings.md#monitoring)) | the settings saved, as JSON; none when they were refused |
| `monitor.refresh` | presses **Refresh** on the **Monitor** page, to collect every reading again at once (administrators; see [Refresh](monitor.md#refresh)) | none |
| `microsoft.settings` | saves the Microsoft sign-in settings on the **Service settings** page (administrators; see [Microsoft sign-in](service-settings.md#microsoft-sign-in)) | what was sent, as JSON: whether sign-in is allowed, the two IDs, and whether a client secret was sent (`secret_changed`), never the secret; none when what was sent was not valid |
| `files.settings` | saves the files settings on the **Service settings** page (administrators; see [Files](service-settings.md#files)) | the settings saved, as JSON; none when they were refused |
| `forwarding.settings` | saves the port forwarding settings on the **Service settings** page (administrators; see [Port forwarding](service-settings.md#port-forwarding)) | the settings saved, as JSON; none when they were refused |
| `git.stage` | stages files in a workspace's repository | the workspace's name |
| `git.unstage` | unstages files | the workspace's name |
| `git.commit` | commits what is staged | the workspace's name — the message is never recorded |
| `git.switch` | switches to a branch | the workspace's name |
| `git.branch` | makes a branch and switches to it | the workspace's name |
| `git.fetch` | refreshes the remote branches | the workspace's name |
| `git.sync` | brings the current branch up to date with the branch it tracks, then pushes it | the workspace's name |
| `git.push` | pushes the current branch | the workspace's name |
| `git.commit_push` | commits what is staged and pushes it | the workspace's name — the message is never recorded |
| `git.clone` | makes a workspace by cloning a repository from GitHub — recorded when rcman takes the request; whether the clone worked is the workspace's state | the repository's address, as given — an address with a user or a token in it is refused, and so recorded with none |
| `github.token` | adds or replaces their GitHub token | none — the token is never recorded |
| `github.forget` | removes their GitHub token | none |
| `claude.login` | starts connecting their Claude account | the Claude account's email address |
| `claude.connect` | finishes connecting with Claude's code | none — the code is never recorded |
| `claude.disconnect` | signs their Claude account out, at once or once their last running server stops | none |
| `terminal.open` | opens the **Terminal** tab on one of their workspaces — recorded also when the workspace is refused | the workspace's name; none when it was refused as not theirs or not there |
| `terminal.close` | closes a **Terminal** tab that opened, or has it closed for them; the result says why | the workspace's name — nothing typed or shown is ever recorded |
| `forward.hand_off` | opens a forwarded port of one of their workspaces, which hands them a way in to it, used once and soon expired (see [Forwarded ports](installation.md#forwarded-ports)) — recorded also when it is refused | the port's address, such as `6080-12.ws.rcman.example.com`; none when what was asked for is no port's address — the way in itself is never recorded |
| `forward.session` | is let in to a forwarded port with the way in they were handed — recorded also when it is refused, where the way in was one rcman handed out | the port's address |
| `websocket.open` | opens a WebSocket to a forwarded port, from the port's own pages | the port's address — nothing sent over it is ever recorded |
| `websocket.close` | closes a WebSocket to a forwarded port, or has it closed for them; the result says why | the port's address |
| `claude.upgrade` | rolls out a Claude Code version, or approves an installed one again (administrators; see [Claude Code versions](claude-version.md)) | the version |
| `claude.mark_failed` | marks a Claude Code version as failed, so that it is not rolled out again until the mark is removed (administrators; see [Claude Code versions](claude-version.md)) | the version and the reason, as JSON (`{"version": ..., "reason": ...}`); no reason when none was given |
| `claude.clear_failed` | removes a Claude Code version's mark as failed (administrators) | the version |
| `claude.delete_version` | deletes a Claude Code version from the store (administrators; see [Deleting a version](claude-version.md#deleting-a-version)) | the version |
| `rcman.upgrade` | asks for rcman to be upgraded from the web interface (administrators; see [Upgrading from the web interface](installation.md#upgrading-from-the-web-interface)) — recorded when rcman takes the request; how the upgrade went is in the [system journal](journal.md#reading-it) and on the **rcman release** page | none |

The result is one of these, or the code of the error the request failed with —
a refused request is recorded too; a terminal closed because its person may not
use rcman any more is `not_allowed`:

| Result | Meaning |
|---|---|
| `ok` | It worked; for `terminal.close`, the shell ended by itself, as `exit` ends it |
| `unrecognised_screen` | It worked, but left the server on a screen rcman does not recognise |
| `committed_not_pushed` | **Commit & Push** made the commit, and the push failed |
| `pulled_not_pushed` | **Sync** brought the branch up to date, and the push failed |
| `terminal_lost` | The page of a terminal closed it, was reloaded, went to another workspace or stopped answering |
| `terminal_replaced` | A terminal opened on the same workspace, in another tab or window, replaced it |
| `workspace_gone` | The terminal's workspace, or the forwarded port's, was deleted, or is not ready, or the person it belongs to is being removed |
| `workspace_rebuilding` | The terminal's workspace, or the forwarded port's, is being rebuilt: its container is being made again |
| `workspace_stopped` | The terminal's workspace, or the forwarded port's, was stopped, or is being stopped |
| `workspace_paused` | The terminal's workspace, or the forwarded port's, was paused, or is being paused |
| `signed_out` | The person signed out of rcman |
| `service_closing` | rcman stopped |
| `forwarding_off` | An administrator turned port forwarding off, which closed the WebSocket |
| `session_ended` | The session the WebSocket was opened in reached its lifetime (see [Port forwarding](service-settings.md#port-forwarding)), or was the oldest of its person's when they had as many as they may |

Administrators are warned about servers on an unrecognised screen, as described
in [Workspaces](workspaces.md#for-administrators).

## How long events are kept

An event cannot be altered once it is recorded; it stays until retention
removes it.

Once a day, and whenever rcman starts, events older than
`RCMAN_AUDIT_RETENTION_DAYS` are deleted, and then the oldest events beyond
`RCMAN_AUDIT_MAX_ROWS`. Both are described in [Configuration](configuration.md).
The journal has its own size limits, set in journald's configuration —
`SystemMaxUse=` and the related settings in `/etc/systemd/journald.conf`.
