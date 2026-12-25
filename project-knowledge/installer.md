# Installer

How to install, for administrators: [the installation guide](../docs/installation.md).
That guide and `install.sh` are one contract: a change to either changes
both, and `tests/test_install.py` holds the guide's options and variables to
the installer's.

## Parts

| File | What it is |
|---|---|
| `install.sh` | Checks it runs as root and that the machine is Ubuntu 26.04, by `ID` and `VERSION_ID` in `/etc/os-release`, read and never sourced, refusing another before it makes anything; takes the installer's lock (see [The lock](#the-lock)), then, with `--rollback`, hands over to the Python installer at once, leaving the clone as it is; otherwise it takes the clone's owner from the clone's folder (refusing root, and an owner other than `$SUDO_USER` where that is set), updates the clone as that owner (fast-forward only, refusing a dirty tree or another branch), starts again if that changed `install.sh`, then hands over. Git may ask only an administrator at a terminal (standard input a terminal and `$SUDO_USER` set); otherwise, as in the upgrade service, it runs with `upgrade.GIT_ENVIRONMENT`'s values, from `/dev/null`, and asks nothing |
| `installer/upgrade.py` | The wrapper of the upgrade from the web interface, installed as `/opt/rcman/bin/rcman-upgrade` and run by `rcman-upgrade.service` (see [Upgrading from the web interface](#upgrading-from-the-web-interface)); the standard library only. Its checks of the clone and its owner are the installer's too |
| `installer/install.py` | Everything else, using the standard library and the clone's `helpers/rules.py`, whose rules' sentences explain a refused setting; run with the system interpreter in isolated mode and UTF-8 mode, it writes no bytecode into the clone and takes the clone off its path once it has imported the rules |
| `installer/templates/` | The files it writes, with `@NAME@` placeholders: the app's environment, rcman's secret key (`secret.env`, `SECRET_ENV`, 0600 root:root, rendered in `ETC` as `configure` finds it, and loaded by `rcman.service` with an `EnvironmentFile=` without `-`, so a missing file keeps rcman from starting; `rcman.env`, which `rcman-proxy`'s group reads, is no place for it), oauth2-proxy's configuration, the two services, the Caddy site block, and the upgrade's two units. A test keeps `TEMPLATES` and the directory equal. Besides the settings, `render` fills in what the installer found out, which `found_out` returns: rcman's uid (`APP_UID`), the default image's name (`WORKSPACE_IMAGE`), the builder image's (`BUILDER_IMAGE`, written as `RCMAN_BUILDER_IMAGE`) and whether the upgrade from the web interface is on (`WEB_UPGRADE_ENABLED`, `true` or `false`, written as `RCMAN_WEB_UPGRADE`); and the wrapper's environment (`UPGRADE_ENVIRONMENT`, from `upgrade.ENVIRONMENT` by `unit_environment`) |
| `installer/workspace/Containerfile` | The default workspace image, built with rcman's own Podman: git, `gh`, Podman with crun, catatonit, `passt` and `uidmap` (its `newuidmap` and `newgidmap` given file capabilities in place of setuid, see [runtime.md](runtime.md#containers-in-a-workspace)), `iproute2`, what Claude Code and rcman need, and the tools a repository's own setup commonly runs ([installation.md](../docs/installation.md#what-the-installer-does) lists them for administrators), from Ubuntu's packages, unpinned; then Docker Engine from Docker's own repository (see [What workspaces are made of](#what-workspaces-are-made-of)). Each `apt-get install` keeps its packages on one line, which `tests/test_install.py` holds. Its label, `helpers/instructions.py` `TOOLS_LABEL` set to `1`, outside rcman's own `rcman.*` labels, says an image is it or is built from it, and so has its tools (see [runtime.md](runtime.md#workspace-instructions)) |
| `installer/builder/` | The devcontainer builder image's build context: its `Containerfile`, the Podman configuration it carries (`containers.conf`, `storage.conf`), and `package.json` with `package-lock.json`, which pin the Dev Containers CLI by integrity |

The pinned versions are `UV_VERSION`, `OAUTH2_PROXY_VERSION`, and those of the tools it
builds (`TMUX_VERSION`, `LIBARCHIVE_VERSION`) in `installer/install.py`, `frontend/.nvmrc` for Node.js, and the CLI in
`installer/builder/package.json` and its lock. Claude Code is not pinned: a fresh
install takes the newest release (`ensure_claude_store`). Every base image the installer builds from is named by tag and digest:
`TOOLS_BUILD_REFERENCE` (the tag `TOOLS_BUILD_IMAGE` and `TOOLS_BUILD_DIGEST`) and the
`FROM` of each Containerfile under `installer/`; a test reads every Containerfile it
finds there and fails on a `FROM` without both (a stage of the same file is pinned
where it is defined). The digest is the registry's own for the tag (its
`Docker-Content-Digest` header, which is the sha256 of the index document it
returns); moving to another tag or another day's image is a change to the line.
Downloads are checked against a checksum that does not come from the page that
serves them where it can be: Node.js's, uv's and oauth2-proxy's archives against
`NODE_SHA256`, `UV_SHA256` and `OAUTH2_PROXY_SHA256` (Node.js's version is
`frontend/.nvmrc`'s, and its pin names the same), the built tools' sources against their pins (`TMUX_SHA256`, `LIBARCHIVE_SHA256`, the one
GitHub gives for libarchive's release asset, which its release signature covers), each
keyed by the version it belongs to (and the architecture), so that a version
changed without its checksums fails `ensure_toolchain` (`_pinned`) and a test that
reads the tables; Claude Code is checked against its release's manifest. To move Node.js,
uv or oauth2-proxy to another version, download each architecture's archive, hash it,
compare the hash with the checksum file the project publishes with the release, and
replace the table's entries together with the version. `ensure_toolchain` fills the
toolchain holding an exclusive lock on a file in it, `TOOLCHAIN_LOCK`, so two
callers filling one toolchain at once, such as two test runs sharing the
tests' toolchain cache, take turns and the second finds what the first
unpacked.

## Rootless Podman

`check_kernel`, the first thing `main` does as root, before a rollback too, refuses a kernel
older than `USERNS_OVERLAY_KERNEL`, or one whose release it cannot read: the devcontainer
builder's Podman mounts overlay inside a user namespace, with no FUSE device (see
[runtime.md](runtime.md#building-an-image)). `ensure_packages` installs `PACKAGES` that are
missing: among them `passt`, whose `pasta` is the containers' network, which Ubuntu's
`podman` only recommends and `--no-install-recommends` leaves out. `ensure_subordinate_ids`
gives `rcman` `SUBORDINATE_COUNT` subordinate uids and gids, a range after every range
already in `/etc/subuid` and `/etc/subgid` (`subordinate_start`), unless it has one that big,
so a machine whose range was made for fewer slots gets a second, full one;
a test holds the count to `MAX_PEOPLE`, `BUILDER_SLOT` and `RANGE` (see [people.md](people.md)).
`ensure_podman` enables linger for `rcman`, starts its user manager, enables `podman.socket` in
it and waits for the socket; when the subordinate ids changed, it tells Podman with a local
`podman system migrate` first. Everything after runs Podman as rcman through that socket
(`as_rcman_podman`). `rcman.service` names the socket's `XDG_RUNTIME_DIR` and runs with
`NoNewPrivileges=yes` and `UMask=0077`.

`PACKAGES` holds `crun`, and `ensure_oci_runtime`, right after `ensure_podman`, asks rcman's
Podman (`podman info`, through `as_rcman_podman`) for its OCI runtime and fails with an
`InstallError` unless it is `OCI_RUNTIME`: the runtime the workspaces and the builder are tested
with. `podman system migrate` stops every running container, so
`check_containers_stopped_before_new_ranges`, which `main` runs before `ensure_subordinate_ids`,
refuses (naming the containers and the remedy, and having changed nothing) when a range is to be
added and rcman's Podman lists a running or paused container. The remedy stops rcman, which
starts a ready workspace's container again when it starts, then `podman unpause --all` before
`podman stop --all`, which exits 0 but leaves a paused container paused. Where its socket is not
there nothing can run, and where the ranges are in place it asks nothing. It refuses before the
range is added, not after, because the next run decides from the files whether a range is
missing, and would not migrate.

`ensure_limits`, after `ensure_oci_runtime`, prepares what the limits on memory, CPU and
processes (see [runtime.md](runtime.md#limits)) need. The user manager's drop-in is in rcman's
home, so it is read and written by rcman (`rcman_write`), which makes its folders too; root
follows no link there (see [Root and rcman's paths](#root-and-rcmans-paths)). `limits_problem`
says why limits cannot be applied, or that it cannot tell, and the installer only warns (`warn`)
and goes on, since limits are off until set: cgroup v2 is missing, a controller of
`LIMIT_CONTROLLERS` is not among those of `user@<uid>.service`'s control group, that group is
empty (which would be the root cgroup, listing every controller) or its list cannot be read;
delegating a controller is the administrator's to decide, and setting a limit later fails with
`limits_not_applied`. It writes two drop-ins with `write_if_changed`: `USER_SLICE_DROP_IN` for
`user-<uid>.slice`, which lifts the ceiling on processes that systemd's own defaults put there,
read by the daemon-reload that starts the services, and `USER_MANAGER_DROP_IN` in rcman's home,
which lifts the user manager's default for the scopes of its containers. `daemon-reexec` of
rcman's user manager (`as_rcman_systemctl`) runs on every install after them, so a failed one is
not left undone; it restarts nothing and ends nothing the manager runs. A second run changes
nothing. The files are named so that they come after systemd's own in the order it reads them.

## Root and rcman's paths

Root must never follow a link inside a path rcman can write: rcman can put a link where
anything inside its home or its socket's folder goes, and root would follow it. So:

- The static tools are not in rcman's home: `TOOLS` is under `ROOT`, root's, and
  `RCMAN_TOOLS_DIR` names it. Each tool the installer builds is built by rcman's Podman
  (`_build_tool`), and the program comes out on
  the container's standard output, not logged (`--log-driver=none`: a log driver of the
  journal would write the program's bytes into the system journal, where they are not
  UTF-8) (the build says what it has to say on standard error,
  `TMUX_BUILD` or `BSDTAR_BUILD`, with the program's sha256 on a last line, `TOOL_SHA256_LINE`,
  that `_build_tool` compares with
  the bytes received, since `is_static` reads only the header), which root writes into the
  tools folder after `is_static`; no scratch folder
  of rcman's is mounted for it. `ensure_tools` touches nothing in rcman's home.
- What the installer makes inside rcman's home is made by rcman: `as_rcman` is the one argv
  builder (it builds on `as_account`, the one place that names `runuser`), and `rcman_do`,
  `rcman_has`, `rcman_link`, `rcman_set_link` and `rcman_write` are the file operations
  built on it (`cat`, `stat`, `install`, `mv`, `ln`, `test`, and `WRITE_SCRIPT`, which
  writes standard input to a file by a rename): no command run as rcman opens a descriptor
  root handed it by its path (`/dev/stdin`, `/dev/fd/N`): once the uid has changed that is a
  new open of root's pipe, which is refused, so the tests' stand-in for `runuser` refuses such
  an argument (`opens_a_descriptor_by_path`). They make the allowed list, the user
  manager's drop-in, the whole Claude store, the database's schema version
  (`database_schema_version`: SQLite asked as rcman, since a database root opened would be
  left files of root's), rcman's Podman socket (`podman_socket_exists`), the health check
  (`HEALTH_SCRIPT` on rcman's socket) and rcman-admin, in rcman's clean environment and from
  `/`. The guard treats `/run/user/` as rcman's as well, and a socket connected to a path of
  rcman's as an act on it. The Claude store is downloaded and checked in a folder of root's
  outside it, and rcman copies the checked file in. The built web interface, which the clone's
  owner's npm wrote, is copied only when it holds no link (`copy_built_tree`).
- The two directories that are themselves rcman's (`STATE` and `RUN`, entries of root-owned
  folders) are changed by `own_directory`, through a descriptor opened with `O_NOFOLLOW` and
  `O_DIRECTORY`: a link in their place is refused, and nothing inside is touched.

`tests/test_install.py` holds this by reading `installer/install.py`: the path constants in
rcman's reach are derived from the values (`rcman_writable_constants`: those equal to or
under `STATE` or `RUN`), and an AST walk follows names assigned from them, parameters whose
default is one, and any account's home (`pw_dir`), and finds each `os` call, `shutil` call,
path method, temporary file, call of a function that itself acts on a path it is given, and
command run without `as_account` that is given one. The one exemption, `own_directory`, is
named with its reason and fails when it has no site left. Planted twins show it fires; the
walk is a net for the mistakes that were made, not a proof: a command built by hand and run as
root with a path in it is found only when `run` is called with it in the same function.

There is no uninstall: [the guide's "Removing rcman"](../docs/installation.md#removing-rcman)
lists by hand what the installer makes. `tests/test_install.py` derives that
list from the installer's own constants — every `Path` constant but those of
`NOT_MADE` in the test, which it only reads and names with a reason, the
constants ending `_USER` or `_GROUP`, the unit names of every constant ending `UNITS`
(`UNITS` and `UPGRADE_UNITS`), `COMMANDS`, rcman's linger entry
and `PACKAGES` — and fails when the section lacks one, so a path, account,
group, unit or package added to the installer is added to the section.

## The lock

One run of the installer goes at a time. `install.sh` opens `INSTALL_LOCK`,
`/opt/rcman/.install.lock`, on fd 9 (`LOCK_FD`) for appending and takes it with
`flock -n`, before the `--rollback` branch, refusing a second run with a message; first it
makes `/opt/rcman` with mode 0755 and refuses it, or the lock, where it is a link or a folder
anyone but root can write. It exports `RCMAN_INSTALL_LOCK_FD=9`, and a run started again after
an update finds it set and opens nothing, so the lock goes on across the `exec`; before anything
else it checks that fd 9 is the lock (`[ /proc/self/fd/9 -ef "$lock" ]`) and holds it
(`flock -n 9`), so a variable set by hand opens no way past the lock. What it runs as
the clone's owner (git) is given no fd 9. `check_lock`, in `main` after `check_kernel` and
before the rollback, refuses unless fd 9 is that file (its device and inode those of the path,
which is no link, in a folder of root's no one else can write) and the lock can be taken on it
without waiting, which it can only by the description that holds it; then it makes fd 9 not
inheritable, so nothing the installer starts holds it.

## Upgrading from the web interface

Off unless `WEB_UPGRADE` (`--web-upgrade`, `yes` or `no`, saved in `install.env`) is `yes`.
`main` takes the clone's owner from `REPO`'s folder with `upgrade.clone_owner` (which must be
`$SUDO_USER` where that is set), and `check_web_upgrade`, before the settings are saved, so a
refused `yes` is not kept, runs with the option on: `upgrade.check_clone`, `UNIT_PATH` on the
clone's path (it is written into `ExecStart=` as it is), and `ls_remote`, `git ls-remote origin
main` as the owner under `env -i` with `upgrade.GIT_ENVIRONMENT`, standard input from
`/dev/null`, a session of its own (no terminal) and `LS_REMOTE_TIMEOUT`, refused unless it
answers with `refs/heads/main`. `ensure_web_upgrade`, after `configure` and before
`start_services`, then, with the option on: installs `UPGRADE_SOURCE` as `UPGRADE_WRAPPER`,
`/opt/rcman/bin/rcman-upgrade`, root's and 0755, by `install_program` (a whole file beside it
renamed over it); makes `UPGRADE_DIR`, `/opt/rcman/upgrade`, root's and group `rcman`'s,
`UPGRADE_DIR_MODE` (0750), by `ensure_upgrade_dir`; writes `UPGRADE_UNITS` into
`/etc/systemd/system`, reloads systemd when either changed, and runs
`systemctl enable --now rcman-upgrade.path` on every run. It never starts, restarts or stops
the service: `UPGRADE_UNITS` is not in `UNITS`, which `start_services` restarts, as the
service may be the one running the installer. When the path unit's file changed, it restarts the
path unit, so that it watches as the file says. With the option off, it disables the units that
are there (`disable --now`), removes them and the wrapper, and reloads systemd; on a machine
that never had it on it does nothing. It refuses to turn the option off inside the upgrade
service, which `upgrade.SERVICE_MARK` in its environment tells, as that would remove the
service running it. The status folder is left. Every release's `COMPLETE`
mark, which names its commit, is 0644 whatever root's umask (`mark_complete`), so rcman can
read the release it runs from `/opt/rcman/current/.complete`.

The request file is `UPGRADE_REQUEST`, `/var/lib/rcman/upgrade.request`: rcman writes it,
`rcman-upgrade.path` watches it with `PathModified=` and starts `rcman-upgrade.service`, and
root never opens it. The service is a `Type=oneshot` of root's, with no `User=` (the one
exemption of the services' rule in [tests.md](tests.md#repository-guards), which says what is
accepted with it), whose `ExecStart=` is
`/usr/bin/python3 -I /opt/rcman/bin/rcman-upgrade --clone <clone> --caddy-user <account>`,
whose `ExecStopPost=` is the same with `--finish` alone (the template names the wrapper's path
as it is, which the services' guard holds it to), whose `Environment=` is `upgrade.ENVIRONMENT`,
each assignment in double quotes (`unit_environment`, which refuses `%`, `$`, quotes,
backslashes and whitespace other than a space), and whose `TimeoutStartSec=` is finite (the
template holds it).

The wrapper (`upgrade.upgrade`) writes the status as `running`, with the release before, runs
`check_clone` (the owner from the clone's folder; refused: uid 0, a uid below `UID_MIN` of
`/etc/login.defs`, or `UID_MIN_FALLBACK` where it names none, and `RCMAN_ACCOUNTS` and Caddy's
account by name; a clone missing one of `REQUIRED` or whose `.git` is not a folder; and, in
`checked_paths`, every file and folder of the clone, walked without following a link, but
`OWNER_ONLY` (`frontend/node_modules` and `frontend/dist`, which only the owner's npm makes and
uses, and `.venv`, the owner's virtualenv, whose `.lock` uv makes writable by anyone and which
root never reads: a release is built from `git archive` and gets a virtualenv of its own), and every folder above it, refused where anyone but root and the owner can write it (another owner, the world's write bit, the sticky folder's too, or a group's
write bit where the group has another member), or where it has an ACL (`ACL_ATTRIBUTES` among
its extended attributes, read without following a link). A link is refused at a path of `REQUIRED`, under
`LINKS_REFUSED_UNDER` (`.git`, `installer`, `helpers`, which root reads by their path from the
clone), where git tracks a path or a folder of one (`tracked`: `git ls-files -z` as the owner,
under `env -i` with `GIT_ENVIRONMENT` and `core.fsmonitor=false`, with no terminal), and above
the clone; elsewhere it is not followed, its mode means nothing, and only its owner is held to
root or the owner, so the links the owner's tools leave (a worktree's
`node_modules/.bin`) pass. `REQUIRED`, all of `.git` and the folders above the clone are checked
first, before `tracked` runs git, which reads `.git`, as the owner; then the whole clone. The whole clone is walked, not only
what install.sh names, because root runs, reads or builds from all of it: `installer/`, the
helpers, git's objects, configuration and hooks, and the project `uv sync` builds; outside the
frontend's packages a clone holds few enough files for that to take no time), then the clone's
`install.sh` with `ENVIRONMENT` alone (`HOME=/root`, `LANG=C.UTF-8`, `PATH` `SECURE_PATH`,
Ubuntu's secure_path, and `GIT_ENVIRONMENT`, which install.sh gives git too), from `/`,
with no terminal, copying what it prints to the journal as it comes; then writes `succeeded` or
`failed`, the error being the last line `install.sh` or the installer said on standard error
beginning `install.sh:`, or else the last line. The installer's summary line (`summary`) is the
JSON line of `release` and `changed`, what the run changed on the machine, Caddy's configuration
and its restart among them; a successful run prints nothing else on standard output, and the
wrapper does not read it. `--finish`
reads only `$SERVICE_RESULT`, `$EXIT_STATUS`, `$INVOCATION_ID` and the status: it changes only a
status of the same invocation, where one still `running`, or a `succeeded` one systemd did not
see succeed, becomes `failed` with the result as its error; a missing or malformed one is
written `failed`; one the wrapper ended itself, or another invocation's, is left.

The status, `upgrade.STATUS`, is `/opt/rcman/upgrade/status.json`: root's and group `rcman`'s,
`STATUS_MODE` (0640), written whole by a rename (`write_status`, which refuses where the
installer's folder is not there rather than make it, so that no record is left: no status, or
one `read_status` does not take, reads to rcman as an upgrade whose state is unknown), and read
back by `read_status`, which takes only a JSON object with exactly `FIELDS`:

| Field | Value |
|---|---|
| `state` | one of `STATES`: `running`, `succeeded`, `failed` |
| `boot_id` | `/proc/sys/kernel/random/boot_id` of the boot the run was in |
| `invocation` | `$INVOCATION_ID` of the unit's run, or `null` where it had none |
| `started` | when the wrapper started, ISO 8601 in UTC to the second; `null` in a status `--finish` made from nothing |
| `finished` | when it ended, the same, or `null` while it runs |
| `from` | the commit in `/opt/rcman/current/.complete` before the run, or `null` |
| `to` | that commit after the run, or `null` while it runs |
| `error` | `null`, or the last line of what went wrong, at most `ERROR_LENGTH` characters |

## What workspaces are made of

- **The tools**, `TOOLS` (`ensure_tools`): the programs it builds, tmux and libarchive's
  bsdtar (which writes a folder's zip, runtime.md's [Streams](runtime.md#streams)), each from
  its pinned source in a throwaway container of `TOOLS_BUILD_REFERENCE`, musl and static, so
  that it needs nothing of any image (`is_static` checks there is no dynamic loader), each
  built again only when the version or checksum it was built from (its stamp,
  `.<program>-version`) changes, and a build that does not arrive whole or static refused
  with the program there kept; bsdtar is built with zlib and nothing else it could link to; the system's static busybox, and `sh` as
  a link to it; the terminal descriptions `TERMINFO`, from the system's;
  `backend/rcman/tmux.conf` of the release; and, by `ensure_podman_tools`, the `podman` and
  `docker` wrappers, their configuration and the `publish.sh`, `state.sh` and `docker.sh`
  (Docker Engine's launcher) they source (`PODMAN_PUBLISH`, `PODMAN_STATE_SH`,
  `PODMAN_DOCKER_SH`), and `daemons.sh` (`PODMAN_DAEMONS_SH`), which rcman runs with the
  busybox's shell to end Docker's daemons before a workspace's Stop or Rebuild, each written
  before the wrapper, readable by everyone and executable by no one, from
  `backend/rcman/podman/` in `PODMAN_TOOLS`, and the workspaces' seccomp profile
  `WORKSPACE_SECCOMP`, which `helpers/seccomp.py` derives from Podman's own (`PODMAN_SECCOMP`,
  which must be there) with its `ALLOWED_CALLS` allowed; `tests/test_seccomp.py` holds the derived
  profile to Podman's with exactly those calls allowed, and plants others, over a fixed
  recording of Podman's profile (`tests/fakes/podman-seccomp.json`), recorded again when the
  product starts failing against real Podman (see
  [runtime.md](runtime.md#containers-in-a-workspace)); and, by `ensure_instructions`, the
  instructions for Claude, each file of `helpers/instructions.py` `FILES` made of the fragments
  in `backend/rcman/instructions/` of the release, in the folder `instructions.FOLDER`, which is
  `0755` and its files `0644`, a changed file renamed over the old one (see
  [runtime.md](runtime.md#workspace-instructions)).
- **The default image** (`ensure_image`): built from `CONTAINERFILE`, in the build context
  `image_context` makes, which the container tests build it from too, unless
  Podman has it, named after the file's content (`workspace_image`), so that a
  changed file makes a new image, and the old one stays the workspaces' it is. Ubuntu's
  packages include `iproute2`, whose `ip` RootlessKit runs in its network namespace, and
  `libcap2-bin`, whose `setcap` gives `newuidmap` and `newgidmap` their capabilities and which
  `iproute2` depends on. A second `RUN` installs Docker Engine from Docker's own apt
  repository: the key is fetched
  from `download.docker.com` and checked with `sha256sum -c` against the sha256 written in
  the file before the deb822 source for the release names it (`Signed-By:`), and every
  package of its one `apt-get install` (`docker-ce`, `docker-ce-cli`, `containerd.io`, the
  buildx and compose plugins and `docker-ce-rootless-extras`) is pinned with `=<version>`,
  which `tests/test_install.py` holds, with a planted twin of each. The install starts no
  daemon and gives root no subordinate ids: the tools' `docker`, as `PODMAN_BIN` comes before
  `/usr/bin` on the PATH, starts a user's daemon on first use and derives root's subordinate
  ids then (see [runtime.md](runtime.md#containers-in-a-workspace)). Moving to another Docker release is a
  change to those pins, and to the key's sha256 where Docker's key changes. Both images
  are built with `build_argv`'s arguments, which the container tests' fixtures build them
  with too: `--layers=false`, so that a build keeps no image of each step, which nothing
  names. Nothing is removed after a build, which would race the running service.
- **The builder image** (`ensure_devcontainer_builder`): built from `BUILDER_DIR` with
  rcman's Podman unless Podman has it, like the default image, so the installer needs
  the network and there is no offline install. It is named `BUILDER_REPOSITORY` and
  tagged by a hash of every file of the folder, names and content
  (`devcontainer_builder_image`), and rcman gets the name as `RCMAN_BUILDER_IMAGE`; the
  images of older tags are removed as far as Podman allows (`prune_devcontainer_builder_images`),
  and only at the end of `main`, once the services have restarted with the new name and
  answered the health check: the service that ran until then is configured with an older one.
  The installer builds the new one beside it and leaves the others alone (`ensure_devcontainer_builder`).
  What runs in it is in [runtime.md](runtime.md#building-an-image).
- **The Claude Code store**, `CLAUDE_STORE` (`ensure_claude_store`):
  where the store has no `current`, or one naming a version that is not there,
  `versions/<version>` for the newest release, the version
  `<CLAUDE_DOWNLOAD>/latest` names, downloaded from the
  `CLAUDE_DOWNLOAD` setting's address — `<version>/manifest.json`, whose
  checksum for the platform (`claude_platform`) the binary,
  `<version>/<platform>/claude`, must have, fetched by `helpers/claude_release.py`, which
  rcman fetches a rolled-out version with too; `current`, set to it in one step
  (afterwards rcman switches it to the version an administrator approves); and `bin/claude`
  leading to `current`. Where there is a `current`, a later run or an upgrade, no version is
  installed; if rcman cannot work with the newest release, an administrator rolls out an older one on the Claude versions page.
  The store is rcman's and readable by every workspace: rcman makes all of it, root only
  fetching and checking the program in a folder of its own. `CLAUDE_DOWNLOAD` is written to the app's environment as
  `RCMAN_CLAUDE_DOWNLOAD`. How rcman changes the store is
  [backend.md](backend.md#claude-code-versions)'s.

## Releases

A release is `/opt/rcman/releases/<a prefix of the commit>` (`build_release`).
It is built where it will stay, because the virtualenv's scripts name their own
path, and marked with `COMPLETE` last; on a failure it is removed, `switch`
refuses a release without the mark, and the next run builds it again. `switch`
makes it current and the old current
previous, and removes the release that falls off; `rollback` swaps the two, after
`check_rollback` has refused a database newer than the previous release reads: the release's
schema version is the number of `MIGRATIONS` in its `backend/rcman/db.py`, read without
running it (`release_schema_version`), the database's is `pragma user_version` asked of SQLite
as rcman (it lags in the file's header until a checkpoint), and a release whose version cannot
be told is not rolled back to.
rcman's unit names paths under `/opt/rcman/current`, and oauth2-proxy's unit
names the toolchain's binary, so a switch needs no change to them. So do the
links `link_commands` puts in `COMMAND_DIR`, on root's path, one for each of
`COMMANDS`, to the release's script of that name: it repairs a link that
points elsewhere and refuses anything there that is not a link. The first
administrator is added with `rcman-admin` (`ensure_admin`), unless they are
there, before the services start.

## The socket

rcman trusts the identity header, so nothing but Caddy may reach it. The unit runs uvicorn with
`--uds` on `SOCKET` and no TCP listener, and with `--ws` naming the implementation of WebSockets
the Terminal tab is carried by, which uvicorn would pick by itself, written down so that a test
can hold it (see [backend.md](backend.md#the-terminal)); uvicorn makes the socket
world-writable, so the protection is its directory, `RUN`: owner `rcman`, group `WEB_GROUP`,
mode 0750, made at boot by the `tmpfiles()` line in `TMPFILES` and made or repaired by
`ensure_runtime_dir` on every run. The group's only member is `CADDY_USER`; `ensure_accounts`
takes anyone else out, and `ensure_caddy` restarts Caddy when its account has just joined, since
Caddy keeps the groups it started with (see [Caddy](#caddy)). The health check
reaches rcman through the socket, and its forwarding server through `FORWARD_SOCKET` beside it
(`/.rcman/health`), as rcman both times (`_status_over_socket`); either not answering 200 within
`HEALTH_TIMEOUT` fails the run.

## Forwarded ports

`rcman.env` sets `RCMAN_FORWARD_SOCKET` to `FORWARD_SOCKET`, in `RUN` beside `SOCKET`, which
rcman's forwarding server listens on, making it world-writable as uvicorn makes its own: the
protection is `RUN` (see [backend.md](backend.md#port-forwarding)). `ExecStart` is the same.
The snippet (`installer/templates/Caddyfile`) holds two sites more, in these forms:

- `*.ws.@DOMAIN@`: `tls { on_demand }`; the sign-in's identity headers deleted
  (`X-Forwarded-Email`, `X-Auth-Request-*`, `X-Forwarded-User`); `reverse_proxy` to
  `FORWARD_SOCKET`; a log of its own whose `format filter` deletes `Cookie`, `Referer`,
  `Set-Cookie` and `Location` and strips the query from the URI.
- `http://127.0.0.1:@ASK_PORT@`: `bind 127.0.0.1`; an `expression` matcher on
  `{http.request.orig_uri}`, the target as it came, equal to the ask path or that path and a
  query, which alone is passed to `FORWARD_SOCKET`, never `SOCKET`; 404 for anything else.

The ask port is the field `ASK_PORT`, with a default, saved as `PROXY_PORT` is, and refused where
it is oauth2-proxy's. `ensure_caddy` has the global options' `on_demand_tls` ask the ask site,
`ask_url(ask_port)` (see [Caddy](#caddy)).

## Caddy

The installer acts and never instructs: `ensure_caddy`, in `main` after `start_services` and
before `health`, writes the snippet, `CADDY_SNIPPET`, puts rcman in `CADDYFILE` and restarts
Caddy, and what it cannot do stops the run. Before anything is written it refuses a `CADDYFILE`
that is not a regular file (`lstat`, so a link is refused), a folder of it that is not root's
alone to write, and `CADDY_API_UNIT` active or enabled, which reads no Caddyfile.

`edit_caddyfile(text, snippet, ask)` is pure: it returns the edited text and what it changed, and
raises InstallError where it refuses. It splices at token offsets, so everything else stays byte
for byte, and a second run changes nothing. Its tokenizer, `caddy_tokens`, reads only what this
needs: a comment starts only where a token would, a quoted (`"…"`) or backticked part of a token
holds whitespace, and a brace is only a `{` or `}` standing alone, so `{host}` and `{$VAR}` are
none; heredocs and the rest are left to `caddy validate`. `caddy_entries` reads the top level:
`import` lines, sites, `(name)` snippets, which are left alone, and a first bare `{`, the global
options; it refuses a site without braces, unbalanced braces and a bare `{` that is not first.

- **A pasted copy** is a top-level site whose addresses are those of one of the rendered
  snippet's sites, or that proxies to `unix/<RUN>/`. Each is removed with the comment lines just
  above it that are lines of the snippet's own comments, never others, and the blank lines after
  it, and `import CADDY_SNIPPET` goes where the first was;
  with neither a copy nor the import, the import is appended.
- **The global options** (`_global_edits`): with none, a block with `on_demand_tls` asking
  `ask` is prepended; with no `on_demand_tls`, one is inserted before the block's closing brace;
  a missing `ask` is added and a different one replaced. Refused: a `permission` in it, two
  `on_demand_tls`, one without a block, and a closing brace the installer adds before that does
  not start its own line. `admin` is not touched.

A Caddyfile that changes is written as a candidate beside it (`_put_beside`: `mkstemp` in its
folder, given the original's mode and owner) and checked with `caddy_validate`, `caddy validate`
as `CADDY_USER`, never as root, within `VALIDATE_WITHIN`. Where Caddy refuses it, the candidate is
removed, the snippet put back, Caddy not restarted, and the run fails with Caddy's words; where
it passes, the original goes to `CADDY_BACKUP` and the candidate replaces `CADDYFILE` by a
rename. Where nothing was edited and the snippet changed or Caddy is to be restarted,
`CADDYFILE` itself is checked so: Caddy is never restarted with a file it refuses, a hand edit's
among them. Caddy, `CADDY_UNIT`,
is restarted, never reloaded, when `CADDY_APPLIED`, the sha256 of the Caddyfile, the snippet and
Caddy's account it was last restarted with, differs, when Caddy's account joined `WEB_GROUP`, or
when Caddy is not active. The unit is `Type=notify`, so a failed restart is a Caddy that did not
come up: what this run changed is put back, Caddy is restarted again, and the run fails; where
it changed nothing, the run fails with Caddy's words alone. `check_caddy_user` refuses an
account of uid 0. Each
edit is in the summary line as `<CADDYFILE>: <what>`, the snippet's path where it changed, and
`caddy.service restarted`.

`gather` keeps the secrets it generates (`GENERATED`: oauth2-proxy's `COOKIE_SECRET`, and
`SECRET_KEY`, rcman's secret key, `secrets.token_hex(helpers.rules.SECRET_KEY_BYTES)`) with
the answers in `install.env`, generating one only where none is saved or given, and refuses a
`SECRET_KEY` given or saved that breaks its rule in `GENERATED_PATTERNS`,
`helpers.rules.SECRET_KEY`, which `backend/rcman/settings.py` holds `RCMAN_SECRET_KEY` to as
well. A web upgrade runs the
installer's full `main` with the saved answers, so it writes `secret.env` as a run from a
terminal does.

The main site sends `/oauth2/start` and `/api/auth/*` to rcman, each in an exact `handle` with
`X-Forwarded-Email` taken off: rcman's sign-in page and Microsoft sign-in
([backend.md](backend.md#microsoft-sign-in)). `handle /oauth2/start` comes before
`handle /oauth2/*` because Caddy sorts the handles of single path matchers, an exact path before
a prefix, whatever their order in the file. Inside the signed-in `route`, after the header is
taken off, `@session header_regexp Cookie (^|;\s*)__Host-rcman-session=[^;\s]` and
`reverse_proxy @session` send a request with rcman's own session cookie straight to rcman,
ahead of `forward_auth`. An `expression` matcher on `{http.request.cookie.__Host-rcman-session}`
does not do: Ubuntu's Caddy leaves the placeholder of a cookie that is not there unreplaced,
so it matches every request without the cookie. The regular expression reads the `Cookie`
header's values, over HTTP/1.1 and HTTP/2 alike, the cookie in a second `Cookie` field among
them. Every other request goes through `forward_auth`,
but for the installed app's files: browsers fetch a manifest without cookies, and a system may fetch the
icons so, which a redirect to the sign-in would leave uninstallable. `@app_files`, a handle ahead of
the signed-in one, sends exactly the manifest, each icon it names, the `apple-touch-icon` and
`/favicon.svg` to rcman, with `X-Forwarded-Email` taken off, so rcman sees no identity on them;
they hold nothing private. It matches `{http.request.orig_uri.path}` with `==`, the path as it
came and in its case: Caddy's `path` matcher ignores case and cleans the path, and
`backend/rcman/spa.py` answers a path that is no file with `index.html`, so a folder matched
there would let any spelling under it reach rcman unsigned. Every other path, a miss beside
those files among them, still goes through `forward_auth`. `tests/test_install.py` holds the
list to what `frontend/public/manifest.webmanifest` and `frontend/index.html` name (see
[frontend.md](frontend.md#layout)).

A request without a sign-in is redirected to `/oauth2/start?rd={uri}`, the page asked for as a
path, which rcman holds to `forward.safe_return` and passes on, encoded, to oauth2-proxy's
`/oauth2/sign_in` or to Microsoft sign-in: oauth2-proxy refuses an absolute `rd` unless its
domain is in `whitelist_domains`, and then sends the browser to `/`. Caddy cannot escape `{uri}`
into the query, so the page's own query runs on in rcman's: where the raw query begins `rd=/`
(`auth.RAW_RETURN`), rcman takes everything after `rd=` as the page, exactly as it came, and reads
no `error` of its own from it, so a deep link keeps its whole query, a `+` and a percent-encoding in
it too. The page's own
**Sign in again** escapes the whole of it, its first slash too
([frontend.md](frontend.md#reporting-failures)), and is read as any parameter. oauth2-proxy
refuses an `rd` with `//`, `/./` or `/../` anywhere, so such a page comes back as the start page
after Google's sign-in.

Not covered: `caddy validate` does not see variables a drop-in of the unit sets, and there is no
health check through Caddy; the stubbed installation runs no Caddy.

## Tests

- `tests/test_install.py`: what the installer decides that needs no real machine, one test for
  each step on the path where it works: the installer run as `install.sh` runs it, writing
  nothing into the clone; settings taken from flags, the environment and the saved file; the
  rendered files; Ubuntu's own Caddyfile edited, the edit validated as Caddy's account, put in
  place and Caddy restarted; a release switched to and rolled back, and a rollback refused for a
  database newer than the release; the subordinate range; the tools, both images and the pruning
  of older builder images; the Claude Code store; the first administrator; the limits' drop-ins;
  the steps that write in rcman's home, run as rcman and changing nothing the second time; the
  allowed list; the Podman tools and the instructions; the summary line as all a run prints; and
  the upgrade from the web interface turned on and off, its service's unit, its checks of the
  clone and the place of its steps. Its guards each have a planted twin: the guide's options and
  its removal section, root's reach into rcman's paths, no command run as rcman opening a
  descriptor by its path, the commands that change accounts and run as one named in one place,
  no downloader of the installer's own, the default image's packages on one line for each
  `apt-get install`, Docker Engine's packages pinned and its key checked first, the base
  images pinned by digest, the toolchain's checksums keyed by their version, every template
  used, every rendered setting one of rcman's settings, and the wrappers' folder. It holds the
  lock too: `check_lock` taking it, and `install.sh` itself, run from a scratch clone with
  stand-ins for `id` and `runuser` and its root and os-release rewritten into the test's folder
  (`Scratch`), handing it to the installer on fd 9 and none of it to git, and refusing a release
  other than Ubuntu 26.04 before it makes anything.
- `tests/test_upgrade.py`: the wrapper, `installer/upgrade.py`: that it imports the standard
  library only (with a planted twin) and runs alone in isolated mode, the owner taken from the
  clone, a path anyone can write refused, what git tracks asked as the owner, a run of a
  stand-in `install.sh` with the fixed environment and no terminal that succeeds and one that
  fails, and `--finish`.
- `tests/test_claude_download.py`: the fake `claude` as a Claude Code release
  (`tests/claude_download.py`), downloaded into a store by the installer's own
  code and run from it.
- `tests/container/test_install_in_container.py`: the real installer, through `install.sh`, as
  root in a stubbed installation: a container of the system image on the tests' engine, with no
  network, real accounts, files, modes and `runuser`, and `systemctl`, `loginctl` and rcman's
  `podman` the recorded stand-ins of `tests/container/stand_ins.py`, under which the installer's
  units really run as their accounts (see [tests.md](tests.md#the-stubbed-installation)). The
  checkout's files become a git origin, and a user `dev` clones it and runs `install.sh`, with
  the fake `claude` as the release it downloads. Its one test runs its check of
  `tests/container/install_checks.py`, of the same name, in the container: the package's
  Caddyfile, kept as the backup, importing the snippet and asking rcman as `caddy adapt` reads
  it as Caddy's account, with Caddy restarted.

What needs systemd, rcman's own rootless Podman, the kernel's limits or the journal is checked
by hand after an installation ([real-claude-checklist.md](real-claude-checklist.md)).

The stubbed installation is a container test, so it runs on demand, by
`make test-container`, not by `make check`; when that run is required is in
[working-rules.md](working-rules.md#tests-and-guards).
