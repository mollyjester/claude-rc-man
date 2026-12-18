# People and rcman-admin

Who may use rcman, kept by rcman itself. How administrators add and remove
people: [the user guide](../docs/users.md).

| Module | What it is |
|---|---|
| `backend/rcman/people.py` | The `people` table and the allowed list |
| `backend/rcman/identity.py` | Who is asking, checked against the table on every request |
| `backend/rcman/routers/people.py` | The Users page's routes, and a workspace's speed, for administrators |
| `backend/rcman/admin.py` | `rcman-admin`, the same from a shell |

## The table

`people` (`backend/rcman/db.py`) holds each person's address, unique whatever
its case and kept in lowercase; whether they are an administrator; their slot;
their state, `active` or `deleting`; their Claude account as their last sign-in
named it (`claude_account`, the `oauthAccount` Claude wrote, or null); and
whether a sign-out of it waits for their running servers (`claude_signing_out`;
see [backend.md](backend.md#claude-accounts)); and the limits on what their workspaces
may use together, `memory_mib`, `cpu_percent` and `pids`, each null for no limit (the
`workspaces` table has the same three, for one workspace; see
[runtime.md](runtime.md#limits)). An address is checked by `EMAIL` in
`helpers/rules.py`, the rule the installer checks the first administrator's by
too. A person's id, and a workspace's, is never given again (`autoincrement`): it names a
volume, a slice and a container, so one given to a new row would adopt what the last left. The slot is
the one thing that is given again. The database has an id of its own (`meta`,
`db.install_id`), put in the labels of the named volumes and the containers rcman makes, so that those of a
database restored from a backup, whose ids come round again, are not adopted.

**The slot** is the uid range every workspace of the person runs in: slot `k`
maps a workspace's ids from 0 onto rcman's subordinate ids from `k × RANGE`
(see [runtime.md](runtime.md#the-runtime)). A person gets the lowest free slot
from 1 to `MAX_PEOPLE` (`people.add`'s `last_slot`, which the route gives as one below the
service's builder slot, `Workspaces.builder_slot`); slot 0 is rcman's own ids, and the table
refuses it.
No two people share a slot, so no two people's workspaces share a range. The
installer gives rcman enough subordinate ids for every slot
(`SUBORDINATE_COUNT` in `installer/install.py`), which a test holds to
`MAX_PEOPLE`. `BUILDER_SLOT`, the slot after the last person's, is the devcontainer
builder's range (see [runtime.md](runtime.md#building-an-image)): the installer
reserves it with the others, and no person is ever given it. A slot a deleted person had
is given to the next person added.

## The allowed list

oauth2-proxy lets in only the addresses in the allowed list,
`RCMAN_ALLOWED_EMAILS` (see [the configuration guide](../docs/configuration.md)):
every `active` person's address, one a line. `write_allowed` writes it whole,
to a file beside it, and renames that over it, so oauth2-proxy, which watches
the file, never reads half of one; it is rcman's, readable by its group, which
oauth2-proxy's account belongs to. rcman writes it as it starts, and again on
every change. rcman's database is its own alone (`db.MODE`, and `UMask=0077` in
`rcman.service`), though oauth2-proxy shares its group; its secret key is in `secret.env`, root's alone,
which systemd reads as root for `rcman.service`, out of that group's reach. The allowed list is oauth2-proxy's, for
Google sign-in; a Microsoft sign-in never reaches oauth2-proxy, and rcman checks it against the
table itself, at the callback and on every request after it
([backend.md](backend.md#microsoft-sign-in)). rcman itself checks every request against the
table, so a removal takes effect at once in rcman whatever oauth2-proxy has read, a Microsoft
session's among them.

## Deleting a person

`Workspaces.delete_person` (`backend/rcman/workspaces.py`) marks the person
`deleting`, from when they are let in nowhere, off the allowed list, and no
workspace is made for them (`not_allowed`); ends a sign-in of theirs that waits for its code
(`on_person_deleting`, `Accounts.forget`) and, since `Accounts` also refuses their status, a
new sign-in and a code once they are marked (`not_allowed`, so that none makes their volume
again); ends their forward sessions and closes their WebSockets and exchanges under way to
forwarded ports (`on_person_deleting`, `forward.Forwarding`, in the service's process only; a
request on a session of theirs is refused from the mark on, as the session's person is read on
every request, so a removal by `rcman-admin`, in a process of its own, refuses each request as it
comes and leaves what is open to end with the container, see
[backend.md](backend.md#port-forwarding)); deletes
every workspace of theirs, container and volume, waiting, for up to `MADE_WITHIN_SECONDS` in
all, while those still being made or rebuilt (a `rebuild_state` in the row) are: what makes
or rebuilds one finishes its deletion once it notices
(see [runtime.md](runtime.md#what-rcman-keeps-and-brings-back)). A thread of this process that
makes one is waited for until it ends, told by the service's condition
([runtime.md](runtime.md#the-workspaces-condition)); one whose thread here has ended and whose
removal failed is not waited for again, so the deletion answers at once. A row no thread of this
process makes - in `rcman-admin`, whose deletion the service's threads finish, or one a restore
under way has not reached - is looked at every `WORKING_POLL_SECONDS` until it is gone or a
thread of this process has ended for it. rcman closing ends the wait. One left answers
`workspace_failed` with `PERSON_DELETION_LEFT`
(`backend/rcman/problems.py`); then, under the person's lock, so that no sign-in or start of theirs is under way, their
Claude sign-in and git folder (see
[runtime.md](runtime.md#a-persons-claude-sign-in)); drops the person's limits (their
slice; see [runtime.md](runtime.md#limits)); then removes their row, their
settings and, with the row (`on delete cascade`), their GitHub token, and
writes the allowed list again; and collects the images nothing refers to now. The sign-in and
git folder go before the row because slots are given again: a file left behind would sign the
next person in, or give them the last one's token. One that cannot be removed leaves the row `deleting`, for
rcman's next start. A person with workspaces cannot be removed from the table: the
workspaces' rows refer to theirs. A deletion that could not remove a workspace answers `workspace_failed`
and leaves the person `deleting`, let in nowhere; that, and a deletion that
rcman's restart cut short, is finished when rcman next starts (see [runtime.md](runtime.md#what-rcman-keeps-and-brings-back)). Anyone may be deleted — oneself, and the
last administrator too: there is no such check, and root can always add an
administrator with `rcman-admin`.

What a deleted person put in the shared space stays. Their slot goes to the next person added, who
gets nothing by it there: each pass of the space's container gives what is there to itself (see
[runtime.md](runtime.md#the-shared-space)).

A deleted person's copy of an image (see [runtime.md](runtime.md#the-runtime))
stays in Podman's storage until the image is removed; that holds for the image of a repository's devcontainer.json, built or pulled, as for the default one.

## rcman-admin

`rcman-admin` is the project's script of that name (`pyproject.toml`), in the
release's virtualenv; the installer links it into `/usr/local/sbin` (see
[installer.md](installer.md)). Its verbs are `add`, `list`, `delete` and `limits`;
`rcman-admin --help` is the reference. It reads the settings the service runs
with from its environment file, `ENV_FILE`, or the one `--env-file` names, and
migrates the database as the service does. Run as root, it runs itself again as
rcman with `runuser`, with rcman's own runtime folder and home, so that it
reaches rcman's Podman socket whatever root's shell had; deleting a person reaches Podman as rcman does
(`delete` waits for a workspace of theirs that the service is making until the service, which
finds it `deleting`, has removed it; with the service stopped it leaves that workspace
`deleting`, answers `workspace_failed`, and the service finishes the deletion when it next
starts), and `limits` reaches the user manager
as rcman does (see [backend.md](backend.md#limits)): with no option it shows the limits of the
person, or of their workspace with `--workspace`, and what is in use (not known where it cannot
be read); with options it sets those and leaves the others, through `Workspaces.set_limits`, so
a refusal is the route's, and a slowed workspace's slice keeps its slowed CPU (see
[runtime.md](runtime.md#slowing-a-workspace)); it sets no speed. `list` shows a person's limits. It answers
in words, and refuses with the problem's own words on stderr and exit status
1. The installer adds the first administrator with it before the services
start.

## Tests

| Tests | What they prove |
|---|---|
| `tests/test_db.py` | The schema: one address and one slot per person, no person removed while workspaces are theirs, no id given again |
| `tests/test_accounts.py` | A person's sign-in removed with them |
| `tests/test_people.py` | The lowest free slot, the allowed list, and the Users page's routes, deleting a person's workspaces and settings among them, their limits and a workspace's speed |
| `tests/test_identity.py` | Who is let in: an active person, by address in any case, and no one else from the moment they are removed |
| `tests/test_admin.py` | `rcman-admin`'s verbs, `limits` among them, running itself again as rcman, and the installed script |
| `tests/test_install.py` | What the installer does of it: the first administrator added by `rcman-admin` as rcman, and the allowed list made by rcman only where there is none |
