# The system journal

rcman runs as the systemd service `rcman`, and what it writes goes to the
system journal on the server. Besides the service's own messages — starting,
stopping, and anything that went wrong inside rcman, such as a workspace it
could not make or bring back when it started, how each
[rebuild](devcontainer.md#rebuilding-a-workspace) of a workspace ended, in one line with the
first line of the reason wherever there is one, that it is waiting for Podman
to answer, that it stopped before work on workspaces had ended, which it finishes when it next
starts, that the workspaces' seccomp profile is missing or not the one derived from Podman's
current one (see [Upgrading](installation.md#upgrading-and-rolling-back)), or that it removed nothing when it started because its table of
workspaces is empty while Podman holds some (see
[Podman's volumes](installation.md#podmans-volumes-are-rcmans)) — it writes three kinds of event there, each as one line of JSON:

- **Audit events**: each request that changed something, as the
  [audit trail](audit.md) records it.
- **Errors reported by the page**: failures a person's browser saw that rcman
  itself could not, described [below](#errors-reported-by-the-page).
- **Output rcman does not recognise**: a server on a screen rcman does not
  recognise, or Claude Code answering in a way it does not, described
  [below](#output-rcman-does-not-recognise).

Among the service's own messages, those about Claude Code versions come from
the logger `rcman.claude_versions`: a version adopted as the approved one, a
version removed from the store, one that could not be had, or a store that could
not be looked into (see [Claude Code versions](claude-version.md)).

When the instructions rcman gives Claude in every workspace (see
[What Claude is told in a workspace](workspaces.md#what-claude-is-told-in-a-workspace)) are missing from rcman's
tools, rcman says so in the journal, at error level from the logger `rcman.workspaces`, in two
places, each with the words "the instructions for Claude are missing from the tools: run the
installer again": once as it starts, alone, and once as it would bring the workspaces back,
after "no workspace was brought back:". Until the installer has run again, no workspace is
made, rebuilt or brought back: those that were ready still read **ready** in rcman's interface,
though a container that stopped is not started and one that was lost is not made again, and
their servers are not started.

When a workspace's server starts and rcman could not write where links to the workspace's files
start, it says so at warning level from the same logger, with the workspace's number and why: "where
links to its files start was not written for Claude". The server starts all the same, and Claude
gives a file's path instead of a link, or a link as the file written before has it.

Those about the [Monitor](monitor.md) come from the logger `rcman.monitor`: a round
that started to fail, or fails for another reason than before, with why, at error level, and
that it collected again, at info level; nothing is written while a round goes on failing for
the same reason, nor when it works. A fault in rcman's own loop around a round is written the
same way, at error level with its traceback; and that rcman cannot tell where Podman's storage
is, at warning level, once while it runs, in which case the host's filesystems leave Podman's
storage out until it can.

Whenever rcman removes the images nothing uses, it also has Podman check its storage and
remove the layers that belong to nothing and are older than `LOOSE_LAYER_AGE` in
`backend/rcman/runtime.py`, such as those a pull, a load or a build that was stopped
leaves. What that check says comes from the logger `rcman.runtime`, each line of it at info
level, such as a "Damaged layer" it removed and why; a check that failed or did not end in
time is written at warning level, and nothing else changes.

Those about the **Terminal** tab come from the logger `rcman.terminals`:
something that went wrong with a terminal inside rcman, such as a shell that
did not start or a session that could not be ended (see
[The terminal](workspaces.md#the-terminal)). They never hold what was typed or
shown.

Those about [forwarded ports](installation.md#forwarded-ports) come from the logger
`rcman.forward`: a relay to a port that did not start, a connection to the forwarding server
that failed inside rcman, or WebSockets that could not all be closed. They never hold a way in
to a port, a session's cookie, or anything sent to or from a port. Those about what relays to
forwarded ports leave behind come from the logger `rcman.forwards`: that a relay left running in
a workspace was ended, at info level, and that what a workspace's relays left could not be read,
at warning level.

Those about downloads, uploads and deletes in the [Files](workspaces.md#files) tab come from the
logger `rcman.transfers`: one ended by a Stop, a Rebuild or a deletion, at info level; and,
at warning level, one that did not start, or that ended before it was whole or done, and
whatever else the tab asked of the workspace or the shared space and it did not answer, such as a
listing, each with what was said there, which can name a file. A file opened in the page is a download
in these lines, and one that grew past the [limit on text](service-settings.md#files) as it was sent
is one that was cut. They never hold what was downloaded or uploaded.

Those about the [shared space](workspaces.md#shared) come from the logger `rcman.shared`, at warning
level: that its container could not be started or looked at, with why, once until it runs again,
though rcman goes on trying; and that rcman stopped while it was being started.

Those about [Microsoft sign-in](service-settings.md#microsoft-sign-in) come from the logger
`rcman.microsoft`, at warning level, one line for each sign-in:

- one that did not start, with the class of what failed;
- one refused while Microsoft's code was redeemed, with the code of the refusal and the class
  of what failed, or with `code=exchange_failed` and the token endpoint's own error code;
- one refused with `code=idp_unreachable reason=busy`, and no class: it waited too long behind
  other sign-ins that were still waiting on Microsoft, which is slow to answer or cannot be
  reached.

They never hold a token, a claim or an address. Any other refusal, such as an account of
another tenant, a guest account or an address rcman does not list, is not written: the person
is told why on the sign-in page.

Only the audit events are also in the audit trail. The journal keeps what it
is given only within its own size limits; see
[how long events are kept](audit.md#how-long-events-are-kept).

Each request that reaches Caddy, the polls included, is also in Caddy's access
log, described in [Installing rcman](installation.md#caddy). It shows the
requests rcman answered, and the status Caddy gave when it could not reach
rcman.

## Reading it

Reading the journal needs root, or membership of the group `adm` or
`systemd-journal`:

```
sudo journalctl -u rcman --grep '"event": "client_error"'
sudo journalctl -u rcman --grep '"event": "unrecognised"'
sudo journalctl -u rcman --grep '"action": '
```

The first shows the errors reported by the page, the second the output rcman
does not recognise, and the third the audit events. Add `-o cat` to have each
line as bare JSON, without the journal's time and process in front of it, for
a tool such as `jq`; `--since` and `--until` narrow it to a time, and `-f`
follows new lines as they are written. Every time in a line is in UTC.

An upgrade from the web interface (see
[Upgrading from the web interface](installation.md#upgrading-from-the-web-interface))
runs as the systemd service `rcman-upgrade`, and what the installer prints as it
upgrades is in the journal under that service:

```
sudo journalctl -u rcman-upgrade
```

## Errors reported by the page

A failure rcman sent itself — a refusal, with its reason — is shown to the
person, and recorded in the audit trail when the request was one that changes
something. Some failures never reach rcman, so the page reports them itself:

- **`unreachable`**: the page could not reach rcman. Either no answer came at
  all — the connection dropped, the browser was offline, or a phone paused the
  page while it was in the background — or Caddy answered, with no answer from
  rcman, that it could not reach it, as it does while rcman restarts or is
  stopped. The person is told the page could not reach rcman. A workspace's
  terminal whose connection closed before it opened is reported so too, with
  `GET /api/terminal`: the browser says nothing of why, so it may also have been
  refused, as a sign-in that has ended is. The person is told the terminal could
  not be opened, and the page asks rcman for the workspaces again, which says so
  when rcman cannot be reached or the sign-in has ended.
- **`signed_out`**: the person's sign-in has ended, and the request was sent
  to sign in again instead of reaching rcman. The person is told so and offered
  **Sign in again**, which signs them in and brings them back to the page.
- **`unexpected_response`**: an answer came that the page could not read —
  one that is not rcman's own, such as an error page from a proxy between the
  browser and Caddy. The person is told rcman answered in a way the page does
  not understand.
- **`page_error`**: a fault in the page itself, not in rcman or the way to it.
  The person is told the same as for `unexpected_response`. These are worth
  reporting to whoever maintains rcman, with the line.

The page keeps what it saw in the browser's memory until a request to rcman
works, and then sends it, one report at a time; the person sees nothing of
it. Alike failures — the same kind, request and status, and the same error —
are one report, counted, with when the first and the last were seen. The page
keeps only a limited number of different reports, `MAX_QUEUED` in
[`frontend/src/clientErrors.ts`](../frontend/src/clientErrors.ts), and leaves
out any more until those are sent. What it keeps is lost when the page is
reloaded or closed, so a failure the person gave up on by reloading is never
reported. The browser's console shows each failure as it happened, for
whoever is at the browser.

rcman accepts only a limited number of reports from a person at once and each minute
(`REPORTS_BURST` and `REPORTS_PER_MINUTE` in
[`backend/rcman/routers/client_errors.py`](../backend/rcman/routers/client_errors.py)); it
refuses the rest with the status 429 and writes nothing for them, so that a page that fails
without end cannot fill the journal.

rcman cuts any text in a report that is longer than it takes, to the lengths
in [`backend/rcman/routers/client_errors.py`](../backend/rcman/routers/client_errors.py),
and adds who sent it. A line holds:

| Field | What it is |
|---|---|
| `event` | `client_error` |
| `at` | When rcman wrote the line |
| `email` | The address of the person whose page sent it |
| `kind` | What kind of failure it was, from the list above |
| `method` | The request's method, or `null` for a `page_error` |
| `path` | The request's path, without its query, or `null` for a `page_error` |
| `status` | The status of the answer, or `null` when none came |
| `name` | The name of the error the page saw, such as `TypeError` |
| `message` | The error's message, such as the browser's `Failed to fetch` |
| `content_type` | The answer's content type, when one came |
| `page` | The page's path in rcman, without its query |
| `visibility` | Whether the page was in view, as the browser said: `visible` or `hidden` |
| `online` | Whether the browser thought it was online |
| `elapsed_ms` | How long the request took before it failed, in milliseconds, or `null` for a `page_error` |
| `count` | How many times the failure was seen |
| `first_at` | When it was first seen, in milliseconds since 1970, by the browser's clock |
| `last_at` | When it was last seen, in the same way |

## Output rcman does not recognise

rcman writes a line when something it relies on enters a state it does not
recognise:

- a server is on a screen rcman does not recognise — in the person's own
  list of workspaces, in **Everyone** or the administrators' warning, or after
  an action on it (see [Workspaces](workspaces.md#when-something-looks-unfamiliar));
- Claude Code answers in a way rcman does not recognise, such as when rcman asks
  it whether it is signed in before starting a server.

It writes the line once, when the state begins, and nothing more while it
lasts. A server is written again only once it has been seen in another state,
or not at all, and then on an unrecognised screen again; a call is written
again only once the same call by the same person, in the same workspace, has
worked and then failed that way again. rcman remembers what it has written
only while it runs, so after it restarts a state that is still there is
written again; two answers arriving out of order can also repeat a line.

A line never holds the screen or what Claude Code said: they show a person's
own work, which may be anything, and administrators never see a person's screen.
The person sees it themselves, with **Show screen** or where the page shows
the failure, and can tell an administrator what it said. The line counts its
lines and holds a fingerprint of them instead, so that lines about the same
output can be told apart from lines about different output:

| Field | What it is |
|---|---|
| `event` | `unrecognised` |
| `at` | When rcman wrote the line |
| `email` | The person's address |
| `code` | `server_unrecognised` for a server on such a screen; `claude_unrecognised_output` for an action that failed with output from Claude Code |
| `verb` | What showed it: `list` for a list of workspaces, or the action, such as `start` or `output` |
| `workspace` | The name of the workspace it is about |
| `lines` | How many lines the screen or the output had |
| `fingerprint` | The start of a SHA-256 hash of those lines, each without its trailing spaces: two lines with the same fingerprint are very likely about the same output |

If rcman cannot look at an answer for output it does not recognise, it writes a
line saying so, with the error, which is not JSON; that is a fault in rcman,
worth reporting to whoever maintains it. The request itself is not affected.
