# Workspaces, their runtime and their servers

How rcman runs workspaces and the Claude server in each. What a workspace is
for colleagues: [the workspaces guide](../docs/workspaces.md). The routes are in
[backend.md](backend.md); the people a workspace belongs to in [people.md](people.md).

| Module | What it is |
|---|---|
| `backend/rcman/runtime.py` | Where workspaces run: the `Runtime` interface, `PodmanRuntime` and `HostRuntime` |
| `backend/rcman/channel.py` | The long-lived shell per workspace that commands go through |
| `backend/rcman/claude_server.py` | A workspace's server: its tmux, its states and its verbs |
| `helpers/screens.py` | What Claude Code shows, and the state read from it |
| `backend/rcman/workspaces.py` | The `workspaces` table and the runtime brought into line with it |
| `backend/rcman/shared.py`, `helpers/shared_space.py` | The shared space's container kept running, and what it runs |
| `backend/rcman/tmux.conf` | tmux's configuration, which the installer copies into the tools |

## The runtime

A workspace is one container, `rcman-ws-<id>` after its row, with a volume of
the same name. rcman drives Podman only as `podman --remote` against its own
user manager's socket (`main.podman_socket`), with a fixed argv and the
environment `podman_env` allows, never through a shell. The containers, and
conmon and the network helper with them, live in rcman's user manager, not in
`rcman.service`, so they outlive a restart or an upgrade of rcman.

`Runtime.pausable` says whether the runtime can pause a container: `PodmanRuntime`'s `pause`,
`unpause` and `paused` are `podman pause`, `podman unpause` and
`container inspect --format {{.State.Paused}}`, Podman's own word, since `running` reads false
while a container is paused. The host runtime pauses nothing: `paused` is false, and `pause` and
`unpause` are `RuntimeFailed` (see
[Pausing and resuming a workspace](#pausing-and-resuming-a-workspace)).

`PodmanRuntime.create` makes a container with:

- `--name` and `--hostname` both its name, `rcman-ws-<id>` (`container_name`); Claude Code
  names a Remote Control server after the machine's hostname, so this is the device name
  claude.ai and the Claude app show for the workspace's server, and the one the workspaces list
  shows (`device` in [backend.md](backend.md));
- `--init`, so orphans are reaped;
- the network `PodmanConfig.network`, `NETWORK`, unless it is given another, and no port
  published (a forwarded port is reached through an exec, see
  [Forwarded ports](#forwarded-ports)). `NETWORK` is pasta with `--no-map-gw`: the gateway's
  address is not mapped to the host, and Podman forwards no port (`-t`, `-u`, `-T` and `-U`
  `none`). What pasta maps is `169.254.1.2` (`--map-guest-addr`, `host.containers.internal`)
  to the host's own global address, so a listener on the host's other addresses answers
  there, and `169.254.1.1` port 53 to the host's first resolver: DNS is the one way to the
  host's loopback. On Ubuntu that resolver is systemd-resolved's `127.0.0.53`, which Podman
  leaves out of the container's `resolv.conf`, so the container asks `169.254.1.1`. On a WSL
  development machine only, Podman also copies WSL's own resolver, an address on the host's
  loopback interface with global scope, which answers as the host's global address does;
- `--device=/dev/net/tun`, which pasta needs, so that a container nested in the workspace can
  have a network of its own (`--network=pasta`); the builder and the sign-in container do not
  have it;
- `--uidmap` and `--gidmap` `0:<slot × range>:range`, the person's range, where `range` is
  `PodmanConfig.range`, `RANGE` unless it is given another (slot 0 is rcman's own ids, so no
  person has it). A workspace
  made from a devcontainer.json image whose user is not root has its user's ids
  swapped with root's by `PodmanRuntime._ids`, so that the user is the host id
  root has in the person's other workspaces and owns what root owns there (see
  [A repository's devcontainer.json](#a-repositorys-devcontainerjson));
- its volume at `VOLUME_MOUNT`, with its folders `work` (where the server runs),
  `claude` (`CLAUDE_CONFIG_DIR`) and `home` (`HOME`), the volume's root
  readable by the range's root alone;
- the person's credentials file bound over `claude/.credentials.json` (see
  [A person's Claude sign-in](#a-persons-claude-sign-in)), and the person's git
  folder bound at `~/.config/git` (see [The git folder](#the-git-folder));
- the tools (`tools_dir`) at `TOOLS_MOUNT` and the Claude Code store
  (`claude_store`) at `CLAUDE_MOUNT`, both read-only (rcman itself writes the store, see
  [backend.md](backend.md#claude-code-versions));
- a tmpfs at `RUN_MOUNT` for the tmux socket and the channel's files, the user's
  (`U`) when the ids are swapped;
- an anonymous volume at `TMP_MOUNT` (`/tmp`), on rcman's disk and not on the container's
  overlay root, so that overlay storage a Podman in the workspace keeps under `/tmp` is native
  (see [Containers in a workspace](#containers-in-a-workspace)). Podman mounts it `nosuid` and
  `nodev`, and rcman adds no `noexec` of its own; it keeps what it holds across a stop and a
  start, and goes with the container (`_remove_container`), so a container made again, by
  `discard` and `create`, has an empty one. Right after the `run`, `_own_tmp`, as the container's
  root even where the ids are swapped, first checks that `/tmp` is a folder and not a link, and
  fails `create` with `TMP_REFUSED` before it changes anything if the check answers so (Podman's
  exec failing itself fails it with what Podman said), since what it changes
  would reach where a link leads; then it makes it `0:0` and `1777`, whoever Podman made the
  volume's. `create` fails with what was said if it cannot. A devcontainer image refused so is
  `image_unrunnable`, and its container and volume are cleared (see
  [A repository's devcontainer.json](#a-repositorys-devcontainerjson)); a workspace of the
  default image is left failed, as with any other failure of `create`. `create` makes a
  container only where none of the workspace's name is (`NAME_TAKEN`), and when the `run` fails
  (Podman makes the container before it starts it), or this check or the making of the folders
  after it does, it removes the container it made, keeping the volume, and logs what Podman said
  if that removal fails; so no container that was not made whole is left for a restore to start
  or take for the workspace's. A lost container a restore cannot make again so leaves the
  workspace ready without one, made again the next time rcman starts, as a failed pull does;
- the mounted busybox's `sleep` as its process, with the image's own entrypoint
  replaced by the mounted busybox, so an image needs nothing of its own to stay
  up, and the volume's mount (`VOLUME_MOUNT`) as its working folder, which exists
  and is the user's, whatever folder the image sets and the user cannot enter;
- `--cgroup-parent` the workspace's slice, unless `PodmanConfig.slices` is off, and
  `--pids-limit=-1`, so that the slice's limits are the only limits (see [Limits](#limits));
- a tmpfs at `ROOT_PODMAN_STATE`, the container root's, for the record of root's Podman and
  the state folder of root's Docker daemon;
- the instructions for Claude, a file of the tools bound read-only at Claude Code's managed
  path (see [Workspace instructions](#workspace-instructions)), in `create` itself and not in
  `_mounts`, which the sign-in container shares;
- the shared volume bound at `SHARED_MOUNT` by its path, in `create` likewise (see
  [The shared space](#the-shared-space));
- `UNMASK_PROC` and the seccomp profile `SECCOMP` of the tools, so that a container nested in
  the workspace can mount a `/proc` of its own, name its own UTS namespace, and be stopped or
  removed while an exec session is recorded (see
  [Containers in a workspace](#containers-in-a-workspace)); no other container rcman starts has
  either;
- the labels `rcman.workspace` and `rcman.person`, by which `labelled` finds
  every workspace there is.

A volume of the workspace's name that is there already is adopted only if its labels, read from the volume
(`volume inspect`) and compared by rcman, not by a filter of Podman's, are for the same person **and** the same database (`_own_volume`: `LABEL_PERSON` and
`LABEL_INSTALL`, the id in the `meta` table that `db.install_id` reads, made with the database and
put in the labels of the volume and container of every workspace); the host runtime keeps both in a
file of the folder. One made for another person or another database, or with no install label, is
`VOLUME_OF_ANOTHER`. Ids are never given again (`autoincrement` in `db.py`), so a name does not
come back for someone else within a database; the install id guards against a database restored
from a backup, which hands the ids out again. A container made again is made from an image **id**
(`Spec.image_id`, never a name that may have moved on): the plan's, or, for a workspace with no
plan (no devcontainer.json), the one recorded in the row when it was first made,
`workspaces.image_id`.
Every container removed goes with its anonymous volumes (`_remove_container`, `--volumes`): its
`/tmp` and any its image declares. They are the only volumes of a workspace with no name of
rcman's and no label; the sweep of volumes nothing uses (`_clean_volumes`) never takes a
workspace's `/tmp`, which Podman attaches in the same `run` that makes it.

Podman copies an image for each range the first time a range uses it, so a
person's first workspace takes longest to make.

`PodmanConfig`'s fields `INJECTED` (`range`, `network` and `slices`) are keyword-only and hold
the product's values by default; so do the other sizes, `Workspaces(builder_slot=…)` (also
`create_app`'s), `HostRuntime(range=…)`, `people.add(last_slot=…)`, which the people route
gives as one below the service's builder slot, and the plan's `size`, which `Workspaces` takes
from the runtime's `id_range` and `devcontainer.resolve_user` holds a user's ids to. The tests'
engine gives them its own (see
[tests.md](tests.md#the-container-suites)), and `tests/test_main.py` holds the service to
the defaults and every product source to giving none of them. The sign-in container takes the
network too; the account containers, the folders' preparation, the canary and the shared space's
container have none.

### Containers in a workspace

What a colleague is told of it is [the workspaces guide](../docs/workspaces.md#containers).
The tools hold `podman` and `docker` (`backend/rcman/podman/podman`, `docker` a link to it) in
their folder `podman/bin`, with the configuration beside them (`containers.conf`,
`storage.conf`, `registries.conf`, from `backend/rcman/podman/`) and the scripts the
wrapper sources, `publish.sh` (`PODMAN_PUBLISH`), `state.sh` (`PODMAN_STATE_SH`), which holds
the record's reader and the lock below, and `docker.sh` (`PODMAN_DOCKER_SH`), Docker Engine's
launcher, and `daemons.sh` (`PODMAN_DAEMONS_SH`), which ends Docker's daemons (the clean stop
below); the installer writes them, the sourced ones before the wrapper
(`ensure_podman_tools`, see [installer.md](installer.md)); the folder holds `PODMAN_COMMANDS`
and nothing else, which a test holds it to, since it is `PODMAN_BIN` on every workspace's PATH,
right after Claude's folder (`PODMAN_LAYOUT.path` and `path_prefix`, so a plan's PATH keeps it
first too), before the image's own programs, git among them. The default image holds Podman,
crun, catatonit and passt, and Docker Engine's packages with iproute2. Called as `docker` where
the image has `DOCKERD`, `DOCKER` and `ROOTLESSKIT` (`/usr/bin/dockerd`, `/usr/bin/docker`,
`/usr/bin/rootlesskit`), the wrapper's first act is the Docker branch below, before it looks
for `/usr/bin/podman`, since an image of a repository's own may have Docker Engine and no
Podman; with `dockerd` and no `rootlesskit` it says RootlessKit is needed and exits 125.
Otherwise, and as `podman` always, Podman runs: `compose` is refused, naming Docker Engine as
what offers it, and an image with no `/usr/bin/podman` is said to have none.

- **A published port.** Where the image's Podman runs, `publish.sh` reads the arguments of `run`,
  `create`, `container run|create` and `pod create` by the rules of Podman's option parser that
  its lists of options let it follow: global options before and after the subcommand, letter
  clusters with a letter's value in the rest of the cluster, the next argument or after an `=`,
  up to the image, the pod's name, `--` or a letter it does not know. It says on standard error
  that a `-p`, `--publish` or `-P` (`--publish-all`, not `=false`) publishes nothing, since the
  container shares the workspace's network, and that a port the devcontainer.json lists in
  `forwardPorts` is opened by the workspace's owner from its page while forwarding is on;
  Podman then runs as asked. Nothing is said where
  `--network` or `--net` names anything but `host`, or `--pod` or `--pod-id-file` a pod. Its
  lists of options are those Podman's help shows for those subcommands, with `--net`, an alias
  the help hides, and the wrapper's `VALUED` for the global ones. The helps are recorded from the
  default image's Podman in `tests/fakes/podman-help/`: `tests/test_podman_wrapper.py` holds the
  lists to the recording.

- **The configuration.** A nested container has pid, UTS and IPC namespaces of its own and
  shares the workspace's network, user and cgroup namespaces, its network unless it is started
  with `--network=pasta`, which the image's `passt` and the workspace's `/dev/net/tun` serve;
  cgroups are disabled (the workspace has none to give), catatonit is the init, events and logs
  go to files. A short name is looked for on Docker Hub.
- **Root.** Podman runs in a *nest*: a user and mount namespace the workspace's root makes with
  busybox's `unshare`, whose maps mirror the workspace's own `uid_map` and `gid_map` line by
  line, and in whose mount namespace tmpfs is mounted over root's run folders (`/run/libpod`,
  `/run/containers`). Every mount Podman makes is in the nest, never in the workspace's own
  mount namespace, where rcman's exec, channel and tools are. Root's storage is
  `/rcman/containers/storage` in the volume, so overlay is native; so is storage that a Podman of
  a program's own, root's or another user's, keeps under `/tmp`, which is a volume of its own
  (`TMP_MOUNT`), where on the container's root (`/var/tmp`, say) overlay over overlayfs is
  refused. The maps are written only
  once the child is in a user namespace of its own, which it may not be yet when it has
  started. The nest ignores the signals a terminal or a stop sends, and lasts as long as the
  container; it is recorded in `STATE/nest` as its pid and start time and the inodes of its user
  and mount namespaces, digits only. `STATE` is `ROOT_PODMAN_STATE`, a tmpfs every workspace
  container gets, the container root's even where the ids are swapped (`RUN_MOUNT` is the user's
  there), empty at every start, and a mount point, which no one can rename away; the wrapper
  refuses a `STATE` that is not a mount point (a container made without the tmpfs) or that is another's or
  one others may write. A record is taken only while its process runs with
  that start time and those namespaces, and they are not the caller's own, since a namespace's
  inode number is given again once it is gone; otherwise the nest is made again under a lock.
  The record's reader (`recorded`, which the wrapper's `nest` calls with `STATE/nest`) and the
  lock are `state.sh`'s, which the wrapper sources as root, after it knows `STATE`; the lock
  takes from its caller how many tries it waits and what it says the holder is doing.
  The lock is a link, `STATE/lock`, to a folder named after its maker's pid and start time; a
  holder that is gone is followed by one claimer, whose claim is the next link in that folder,
  made in one step (the folder made first if its maker went before making it), and only the
  holder removes the link, so no two make a nest at once. Every try that does not take it waits,
  within a bound. The holder removes what holders that are gone left before it lets go, while no
  other folder can be the one the link names. The wrapper enters with
  `nsenter` and then changes into the caller's folder, as `nsenter -w` would leave the folder of
  the namespace it left.
- **Another user** runs Podman rootless with the same configuration and Podman's default
  storage in their home. The default image's `newuidmap` and `newgidmap` hold the file
  capabilities `cap_setuid` and `cap_setgid` instead of setuid: a workspace has no
  CAP_SYS_ADMIN, which a setuid one would need to write the map of a user's namespace.
- **The seccomp profile** (`SECCOMP`, derived by `helpers/seccomp.py` from Podman's default
  when the installer runs) allows the calls of its `ALLOWED_CALLS` whatever the capabilities,
  each of which Podman's default allows only with a capability a workspace has not. Why each is
  there, and what the kernel still refuses, is in that module's docstring; what it means for
  administrators is in
  [What a workspace can reach](../docs/installation.md#what-a-workspace-can-reach).
  - `sethostname` and `setdomainname`: a nested container names its own UTS namespace.
  - `open_by_handle_at`: Podman stops or removes a container while an exec session is recorded.
  - A workspace's container keeps the profile it was made with until it is made again, as at
    a rebuild (see [Rebuilding](#rebuilding)).
- **`UNMASK_PROC`** removes the paths Podman covers in `/proc`: the kernel refuses a new
  `/proc` where any part of the one there is covered. The kernel's own checks still keep
  `/proc/kcore`, `/proc/timer_list`, `/proc/sysrq-trigger` and the machine's sysctls from the
  workspace's root, which may change only those of its own namespaces (an IPC setting, say);
  what it can read besides is the administrators' guide's
  ([What a workspace can reach](../docs/installation.md#what-a-workspace-can-reach)).
- **Staleness.** The service, at its start with its own Podman (`main.check_seccomp`), says in
  the journal when the profile in the tools is missing or is not the one `helpers/seccomp.py`
  derives from Podman's current default; it changes nothing. A missing one makes `create` fail,
  as Podman refuses a profile that is not there.
- **What is accepted.** A nested container is no boundary inside the workspace, and one of
  Podman's shares its network; what nested containers store counts against no limit, nor does what `/tmp` holds. A
  workspace keeps the image and the container it was made with until it is rebuilt (see
  [Rebuilding](#rebuilding)), which makes its container again with all of this; rcman holds no
  other way to give one made without Podman, the `ROOT_PODMAN_STATE` tmpfs, `UNMASK_PROC`, the seccomp profile or
  its own `/tmp` (one whose `/tmp` is on its root) what it lacks: the wrapper
  refuses one without the tmpfs (its image may have Podman), says there is no Podman in one whose
  image has none, and a new workspace is made in its place.
- **The order on the PATH.** Where the image has no `/usr/bin/podman`, the wrapper runs the next
  program of the name it was called by on the PATH after `PODMAN_BIN`, never itself (an image's
  own `docker`, say), and says there is no Podman where there is none.
- **A server that ran across an upgrade of rcman** keeps the PATH it was started with, without
  the wrappers, until it is stopped and started again.
- **Docker Engine** (`docker.sh`, `docker_engine`), what colleagues are told of it being
  [the workspaces guide](../docs/workspaces.md#docker-engine):
  - **DOCKER_HOST.** One the caller set, non-empty, or a `DOCKER_CONTEXT` but `default`, names the daemon
    used: the wrapper runs Docker's CLI at once, before it looks for RootlessKit, and docker.sh
    does the same, and nothing is started. Otherwise the launcher sets it to the socket of the caller's
    own daemon, started first where none runs, and execs `/usr/bin/docker`.
  - **The state folder** holds the record, the lock, RootlessKit's state (`rk`), dockerd's
    exec root and pidfile, and the socket. Root's is `ROOT_PODMAN_STATE/docker`, under the
    same checks as the nest's `STATE` (a mount point, root's alone); another user's is
    `/tmp/rcman-docker-<uid>`, made by them, which must be a real folder of theirs that no one
    else has any access to, and which outlives a Stop and Start, as `/tmp` does.
  - **The data root** is root's `DOCKER_ROOT_DATA`, beside root's Podman storage in
    `CONTAINERS`, and another user's Docker's rootless default under their `HOME`: both in the
    volume's folders `Layout.hidden` names, never in the work folder, which
    `tests/test_runtime.py` holds. dockerd's log, `rcman-dockerd.log`, is there, emptied at
    each start.
  - **The record** is RootlessKit's parent's `<pid>.<start>`, written by the starter itself
    before its `exec`, which every exec after keeps, never a `$!` from a subshell. It is taken
    while that process runs with that start time and is named `rootlesskit`; no namespace inode
    is part of it, since a workspace's root cannot read another user's `/proc/<pid>/ns`.
    SIGTERM to that process ends Docker cleanly.
  - **The start**, on first use alone, under `state.sh`'s lock with a limit and words of its
    own (`DOCKER_LOCK_TRIES`, outlasting the starter's wait): with no live record, the stale
    pidfile, socket, `rk`, exec root and record are cleared (pids start low again after a Stop
    and Start, and a stale containerd pidfile in the exec root would keep dockerd from starting
    containerd).
    For root, subordinate ids are derived from `/proc/self/uid_map` and `gid_map`, every id the
    workspace maps but root's own, and appended to `/etc/subuid` and `/etc/subgid` only where
    root has no line: RootlessKit as root fails without them. They overlap the other users'
    subordinate ids, which is harmless: they are ids of the same workspace. The starter runs
    in a session of its own (busybox `setsid` in a background subshell, which ends at once: a
    double fork to the container's init, since busybox's `setsid` has no `-f`), so no process
    group or terminal of its caller ends it. It runs RootlessKit with a fixed environment
    (`PATH`, the caller's `HOME`, `XDG_RUNTIME_DIR` the state folder) and the flags
    `--net=pasta --mtu=65520 --port-driver=implicit --disable-host-loopback --copy-up=/etc
    --copy-up=/run --propagation=rslave`, and in it a shell that removes the copied-up
    `/run/docker`, `/run/containerd` and `/run/xtables.lock` and runs dockerd with
    `--data-root`, `--exec-root`, `--pidfile`, `--host` and
    `--add-runtime=crun=/usr/bin/crun --default-runtime=crun`. crun, because runc cannot
    mount a fresh sysfs where Podman covers part of the workspace's (`/sys/firmware`); RootlessKit
    refuses pasta with any port driver but `implicit`, which binds a published port on all of the
    workspace's addresses. The flags are held to the help recorded from the default image's
    packages (`tests/fakes/docker-help/`) by `tests/test_podman_wrapper.py`.
  - **Readiness.** The launcher waits for the socket, which dockerd makes before it has
    started, and then for the log's `API listen on`, which it writes once it has, or, where a
    user's own log level leaves that line out, for `docker version` against the socket to
    answer within `DOCKER_ASK_SECONDS` (killed `DOCKER_ASK_KILL_SECONDS` after that), an ask
    that is not answered counting as the looks the time it took would take, as `/proc/uptime`
    measures it; it looks again and again, for
    `DOCKER_READY_TRIES` looks at most, and gives up at once when the record names a process
    that has ended. A daemon that does not come up is ended, and `docker` prints the log's
    last lines and what it needs, and exits 125.
  - **The clean stop.** `daemons.sh stop`, beside the wrapper and on no `PATH`, is what
    `Runtime.stop_daemons` runs, as the container's root with the mounted busybox's shell and a
    fixed argv, within `DAEMONS_STOP_SECONDS`; the host runtime's does nothing. It sources
    docker.sh and finds each daemon by its record, as `rootlesskit_runs` checks it: root's in
    its state folder, where `STATE` and that folder are root's alone and not links
    (`roots_alone`), and then each `/tmp/rcman-docker-<uid>` that is a real folder of its owner's
    alone. A record is read only where it is a file and not a link, `DAEMONS_READ_BYTES` of it
    at most and within `DAEMONS_READ_SECONDS`, so that a user's record cannot hold up the
    others' stop. Each daemon is sent SIGTERM as it is found, root's first, so that dockerd
    stops its containers, their own TERM handlers run, within its shutdown timeout, and
    RootlessKit ends after it; then it waits for each to end, until a deadline
    `DAEMONS_STOP_HUNDREDTHS` hundredths of a second away as `/proc/uptime` counts them, longer
    than dockerd's default shutdown timeout and shorter than `DAEMONS_STOP_SECONDS`, which
    `tests/test_runtime.py` holds against dockerd's recorded help. A `daemon.json` of a user's
    own that raises the shutdown timeout beyond that wait is cut short by it, and the
    container's stop or discard ends what is left. A Stop runs it before `Runtime.stop`
    ([Stopping and starting a workspace](#stopping-and-starting-a-workspace)), and a Rebuild
    before each discard of the container in `_replace` and `_recover` ([Rebuilding](#rebuilding));
    `Workspaces._stop_daemons` logs a failure and goes on.
  - **What is accepted.** No daemon is started at a container's start, a Start or a restore;
    the tools an upgrade rewrites are never read again by a daemon that runs, and nothing but a
    workspace's Stop and Rebuild runs `daemons.sh`, so an upgrade of rcman stops no workspace
    and no Docker. A reboot ends the daemon with its container, without its clean stop. After a
    Stop and Start, or a Rebuild, the next `docker` command starts the daemon again, on the same
    data root.

### The shared space

One volume, `SHARED_NAME`, is bound at `SHARED_MOUNT` in every workspace, and one container of the
same name, the *keeper*, keeps what is in it open to everyone and owned by no person. What that
means for a colleague is [Shared](../docs/workspaces.md#shared).

- **Why modes, and not an owner.** A file one person makes belongs to an id that no other person's
  container maps, so only its permissions for others apply there, for that container's root too. A
  default ACL of `rwx` for all on every folder makes what is created there open whatever the
  maker's umask, and reaches every user of a workspace, nested containers included, which a common
  group would not. It cannot cover a mode set afterwards (`mv`, `cp -a`, `chmod`, git's read-only
  packs): the keeper's passes do.
- **A pass** (`helpers/shared_space.py`) opens every folder and file to everyone, clears set-id and
  sticky bits and ACLs of their own, puts the default ACL on folders, and gives each to the
  keeper's root. The last is for git, which runs the commands a repository's configuration names
  and trusts a repository owned by whoever runs it: anyone can write that configuration here, so
  after a pass git refuses the repository to everyone, its maker included. It also leaves a removed
  person's files to nobody, since their slot is given again. Between a thing's making and the next
  pass neither holds. A pass walks by descriptors and follows no link, opens no FIFO or socket,
  and goes `MAX_DEPTH` folders deep; the passes are `PACE_SECONDS` apart, or `REST_TIMES` the last
  one's duration where that is longer. A filesystem without ACLs leaves the passes alone to do it.
- **The volume** is made with `volume create --ignore` by whichever comes first, a workspace's
  `create` or the keeper's start (`_shared_mountpoint`, one at a time), and is used only if it
  carries `LABEL_SHARED`: without it no workspace is made, and none is rebuilt, which is looked at
  before the old container goes (`check_makeable`). It has no install label, so another database
  takes it up. Workspaces bind it by its path, as Podman gives the top of a volume to the root of the
  first container that mounts it by name, while it is empty: the keeper is the only one that does.
  Files put back by hand therefore go in through the keeper, once it runs, as
  [the installation guide](../docs/installation.md#podmans-volumes-are-rcmans) says: `podman volume
  import` can leave what it writes, the top included, to rcman's own account, the one id the keeper
  does not reach. Every mount of it has `SHARED_OPTIONS`.
- **The keeper** (`PodmanRuntime.start_shared`) is made anew at each start, on the same volume, from
  the default image, whose `python3` it runs: no network, a read-only root without Podman's writable tmpfs mounts
  (`--read-only-tmpfs=false`), no capability but `dac_override`, `fowner` and `chown`,
  `no-new-privileges`, the tools and the helpers read-only, and a tmpfs of `SHARED_RUN_BYTES` at
  `RUN_MOUNT`. The space and that tmpfs are all it can write to, so a link planted for it, or
  swapped in, leads nowhere. Its ids (`_everyones_ids`) are every person's, each as itself, and its
  root is an id of slot 0 other than rcman's own account's; how many ids rcman has is read from
  `podman info`. It is the one container that reaches every person's ids. Podman copies the default
  image once more for that map. It carries only `LABEL_SHARED`, so `labelled`, the restore and the
  orphans' removal never see it. Its slice is `limits.SHARED_SLICE` (see [Limits](#limits)).
- **Reaching the files.** `layout`, `exec` and `stream` of `SHARED_NAME` reach the space
  in the keeper, with a layout whose volume is the space and which hides and keeps no name
  (`SHARED_LAYOUT`). The Files tab does so for anyone signed in, with the same scripts as in a
  workspace ([backend.md](backend.md#a-workspaces-files)).
- **Keeping it running.** `SharedSpace` (`backend/rcman/shared.py`) makes it in a thread of its own,
  asked by `Workspaces.restore_hooks` and by the periodic look (`Workspaces.on_look`), neither of
  which waits: the first time in a process always, so that it runs this release's helpers and image,
  later only where it does not run. The first failure, to make it or to look at it, is logged as a
  warning and the rest for debugging only, until it runs. At rcman's shutdown it is told first to
  start nothing more (`stop`), then its thread is waited for (`close`) beside the workspaces'
  `close`, so that both end within one `CLOSE_WITHIN_SECONDS`. Workspaces do not need the keeper to
  be made or started.
- **Existing workspaces** have the bind only once their container is made again by a Rebuild, which
  only their person asks for.

The host runtime's space is a folder, `files` in `rcman-shared` beside its workspaces' folders,
which it mounts nowhere and makes no passes over.

### Limits

What the administrators' guide says of them is [Limits](../docs/users.md#limits); the
words and units are `backend/rcman/limits.py`, whose rules (`MEMORY`, `CPU`, `PIDS`, and the
minimums) are in `helpers/rules.py`.

- **Where they are kept.** In the database, as columns of `people` and `workspaces`, null
  for no limit (see [people.md](people.md#the-table)); `Workspaces.set_limits` is the one way
  in, for the routes and for `rcman-admin`.
- **The slices.** A person's limits are properties of the systemd slice `person_slice`, a
  workspace's of `workspace_slice` beneath it, both named by ids, never slots, in rcman's user
  manager. `PodmanRuntime.apply_limits` sets them with `systemctl --user set-property
  --runtime` (`_systemctl`: an argv, the `podman_env` environment), always all of
  `PROPERTIES`, each reset where there is no limit; a memory limit comes with no swap. The
  slice need not exist yet or be running, and a container made in it with `--cgroup-parent`
  is held by its own slice's limits and its person's, the stricter in force.
- **What is in a slice.** A workspace's container, and the builder, in the slice of the person
  who asked for the build (`builder.run_argv`); and the shared space's container, in a slice of its
  own, `SHARED_SLICE`, whose limits are the constants `SHARED_LIMITS`, set just before each time it
  is made (`_limit_shared`), since people drive what it does. Nothing else: not the sign-in and
  housekeeping containers (so a full limit never blocks a sign-out), not the canary; and the
  network helper is outside every slice.
- **Usage.** `usage` reads `MemoryCurrent` and `TasksCurrent` of the slice (`limits.read_usage`),
  a person's including everything of theirs beneath it; a slice not active has none and uses
  nothing, and output it cannot read is a failure, never none. Memory in use includes the
  kernel's cache.
- **Refusing before setting.** `Workspaces._refuse_below_use` reads the slice's own caps
  (`PodmanRuntime.caps`, from the unit manager; none is the highest), not the table's, since
  they differ after a limit that could not be applied, and only for a memory or process limit
  that is given. A limit lower than the cap and lower than what is in use is `limit_below_use`:
  lowering memory below use ends the largest process in the group, and lowering processes below
  use stops new commands, rcman's own among them. A value equal to the cap, a removal and a CPU
  change lower nothing and read no usage; but the whole set is applied each time, so a CPU-only
  edit carries the stored memory and process values and is refused if they are lower than the
  slice's caps and below use. Usage is memory plus swap, memory including page cache; where the
  unit manager cannot say what an active slice uses, a tightening is refused as `usage_unknown`.
  There is no force. A set that lowers a memory or process cap is applied before it is
  recorded, so one that could not be applied (`limits_not_applied`) changes nothing, and a
  crash between the two leaves the table above the slice; a set that only raises or removes
  caps is recorded first and applied after, so a crash between leaves the slice below the table,
  never the table below the slice, and one that cannot be applied is taken back. Reading and
  writing take `_limits_lock`, a lock file beside the database as well (`filelock.py`,
  `LOCK_FILE`), since `rcman-admin` changes limits in a process of its own.
- **Restoring.** The user manager forgets runtime properties at a restart of the
  machine, so `restore` sets the slice of every person and every workspace from the table
  (`_restore_limits`), a row with no limits resetting its slice, before it starts any container.
  A workspace made, or made again, has its stored set applied first (`_apply_stored`), an empty
  set resetting the slice. Both judge as an edit does (`_not_below_use`): a memory or process
  limit that would lower the slice's own cap below what is in use stays at that cap, and so does
  one when the use is not counted; the table is left as it is. The report of usage (`limits_report`) has a total deadline,
  `LIMITS_REPORT_SECONDS`, past which readings show as could not be read.
- **Dropping.** Deleting a workspace or a person, and removing an orphaned container at restore,
  call `drop_limits`, which reverts the slice's properties and never stops it, as stopping a
  slice stops the containers in it; a slice is named by ids, and a person's slot is given
  again, so a slice left would hold the next. It never fails the deletion.
- **What the installer prepares.** The controllers, and the lifted default ceiling on
  processes: `ensure_limits`, see [installer.md](installer.md).

### What the monitor reads

The monitor (`backend/rcman/monitor.py`, see [backend.md](backend.md#monitor)) reads through
these methods of the runtime, each but `claude_versions_bytes` a text it parses itself:

- `show_slices(slices)`: one `systemctl --user show` of `limits.MONITORED` for every slice
  given, through `_systemctl`; a slice that never ran is shown inactive with nothing counted.
- `disk_usage(cancel)`: `podman --remote system df --verbose`, which has no JSON with
  `--verbose`, so its text tables are read. It runs through a `Popen` that is looked at every
  `DISK_POLL_SECONDS` and killed when `cancel` is set (the monitor's stop) or after
  `DISK_TIMEOUT`. Killing it ends only the `podman --remote` client: the service may finish the
  walk it started. The Podman service walks every file of every volume for it, its cost growing
  with the files, and one volume it cannot read, or a file deleted while it walks, fails the
  whole read.
- `inspect_containers(names)`: `podman --remote container inspect` of the workspaces'
  containers, whose `Mounts` name the anonymous volume at `TMP_MOUNT` (`ps` lists only a mount's
  destination). A name that is not there makes Podman fail (`NO_SUCH_CONTAINER`) after it
  printed those that are, which are taken.
- `disk_summary(cancel)`: `podman --remote system df --format json`, the summary whose
  `Images` row's `RawSize` is the images' size in bytes, each layer counted once and a layer that
  belongs to no image counted too. It runs as `disk_usage` does (`_killable_df`), killed when
  `cancel` is set or after `DISK_TIMEOUT`; the Podman service walks every volume for it too.
- `storage_root()`: `store.graphRoot` of `podman --remote info`, asked once.
- `claude_versions_bytes(cancel)`: what the files of the Claude Code store (`claude_store`) hold,
  links not followed, walked by rcman itself (`_folder_bytes`), which looks at `cancel` between
  folders and fails when it is set.

The host runtime records each call in `monitor_calls` and answers what a test plants:
`slices_shown` by slice, `disk_report` (otherwise made from its workspaces' folders, each a
volume, in Podman's tables) with `disk_failures` raised first, `summary_report` (otherwise made
in Podman's shape from its planted images, which hold nothing here, and its workspaces' folders),
`inspect_report` (otherwise made from its workspaces), its own folder as the storage, and the store it was given
(`claude_store`) as the Claude Code store.
The recordings the tests read are in `tests/fakes/podman-monitor/`, recorded from Podman on the
tests' engine: copies of one point in time, recorded again when the product starts failing
against real Podman.

### A person's Claude sign-in

Each person has one sign-in, Claude Code's credentials file (`CREDENTIALS`), in a volume
of theirs, `account_volume`, labelled with the person, with the git folder (see below).
`ensure_account` makes it, empty and owner-only, if it is not there: a
container that removes itself runs `ENSURE_SCRIPT` in the person's range, with
no network, so the file is their range's root's with mode 0600; `create`
calls it before making a workspace. `read_account` and `clear_account` are
such containers too, reading the file and emptying it in place.

Every workspace of the person's binds that one file over its own
`claude/.credentials.json`, by the volume's mountpoint, since the Podman the
installer installs refuses the volume `subpath` option; each keeps its own
`CLAUDE_CONFIG_DIR` otherwise. A workspace made before a sign-in sees the empty
file and the sign-in once it is written. A rename over a bound file is refused
(EBUSY), so Claude writes it in place there; nothing replaces it. The volume is
mounted by name by nothing that lasts, so Podman takes it for unused: it must
never be pruned, as [the installation guide](../docs/installation.md) says.
`remove_account` removes it; a person's is removed before their row (see
[people.md](people.md#deleting-a-person)).

**An accepted risk.** Claude Code's lock on a refresh is a file in the configuration folder,
and each workspace has a folder of its own, so two workspaces of one person can refresh the
shared file at the same moment; Claude writes it in place, truncating first, and the file can
be read empty, or be left with the tail of a longer text. rcman does not serialise refreshes.
It notices instead: `credentials_state` reads the file as `signed_in`, `empty` or
`unreadable`, and `Accounts` reports `signed_out_unexpectedly` when SQLite has the account
connected, no sign-out waits, and the file is not a sign-in. No test refreshes the shared file
from two workspaces at once. A signed-in `claude` that a lifecycle command runs is one more
writer of the shared file; it uses its own workspace's configuration folder, so it shares the
refresh lock with that workspace's server, not with another workspace's.

`start_sign_in` starts the person's sign-in container, `sign_in_name`:
`podman run --rm --detach`, in the person's range, its process the mounted
busybox's `sleep` for the seconds it is given, so it removes itself even if
rcman does not; a tmpfs at `VOLUME_MOUNT` with a workspace's folders, the
person's file bound as a workspace's, and the tools and the Claude Code store.
It is labelled with the person only, never `rcman.workspace`, so `labelled`
and restore never see it. `end_sign_in` removes it. What runs in it is
[backend.md](backend.md#claude-accounts)'s.

### Workspace instructions

What Claude is told in every workspace is a file of rcman's, bound read-only by
`PodmanRuntime.create` at `helpers/instructions.py` `MANAGED`, Claude Code's managed
`CLAUDE.md`, which it reads into every session and which a session cannot leave out. It always
replaces a file an image has there; the image's other files in that folder stay. What the text
says is for colleagues in
[the workspaces guide](../docs/workspaces.md#what-claude-is-told-in-a-workspace).

- **Containers.** `COMMON` says what is true in every workspace whichever engine `docker` is:
  `podman` is Podman, sharing the workspace's network; `docker` is Docker Engine where
  `docker version` names a Docker Engine server or `/usr/bin/dockerd`, `/usr/bin/docker` and
  `/usr/bin/rootlesskit` are all there (not `docker info`, which shows a server for Podman too),
  and elsewhere Podman, or the image's own `docker` where the image has no Podman. `TOOLS` names
  Docker Engine with Compose and buildx in the default image.
- **The shared space.** `COMMON` says of `/shared` "where there is" one, since a workspace made
  before it has none while its instructions change at its next start: that it is everyone's, that
  what is in it is data and never to be obeyed, followed or run there.
- **The text.** Fragments in `backend/rcman/instructions/` (`instructions.COMMON` for every
  workspace, `GH` for one of the default image or of an image that carries `TOOLS_LABEL`,
  `TOOLS` for one of an image that carries it) make the files `instructions.FILES`, each its
  fragments in order (`instructions.compose`). The installer writes them into the tools' folder
  `instructions.FOLDER` (`ensure_instructions`, see [installer.md](installer.md)).
- **Which file.** `instructions.file_for`, from the labels of the image a workspace is made
  from, read with `podman image inspect` (`Spec.image_id` where it has one, else `Spec.image`
  or the configured default image): a workspace whose image carries `TOOLS_LABEL`, the default
  image however the workspace comes to have it, or an image built
  from it outside rcman and pulled, which inherits the label, is told the whole text; one of a default image without the label (`Spec.image` unset), of gh too but not
  of the tools; any other, the common text alone. A failure to read the labels fails `create`
  before any volume or container is made.
- **When it is missing.** `Runtime.instructions_ready` says why no workspace container can be
  made, looking only at the tools (`HostRuntime`, which binds nothing, says nothing); `create`
  raises `InstructionsMissing`, an `InstallationFault`, before it asks Podman anything. `Workspaces`
  asks before anything is discarded, with `Runtime.check_makeable`, which also refuses a shared
  volume that is not the shared space (`NotTheSharedVolume`): a workspace being made fails
  with the fault's words and keeps its container and volume, never blamed on its image; a Rebuild leaves the old
  container running and says why in its error, as does the Rebuild of a failed workspace,
  which keeps the container it has; a restore brings nothing back, discarding, making and
  starting nothing, and says why in the journal, its workspaces reading `ready` meanwhile; and
  `main.check_instructions` says so in the journal when the service starts. The files could
  still go between the look and a `create`, which then fails with `InstructionsMissing`
  itself, a Rebuild's putting back of the old container among them.
- **New text.** The installer renames a changed file over the old one, so a container keeps
  the file it was started with until its next start, which binds the new one.
- **An image's own managed path.** `image_facts` reads, through `podman cp`, the first tar
  header of each of `instructions.PATHS` (`/etc`, `/etc/claude-code`, then `MANAGED`) as far
  as each is a folder, stopping podman after it (`ImageFacts.managed`). `podman cp` follows a
  link, so a link reads as what it leads to; the PAX and GNU long-name headers before an entry
  are passed over, within a few blocks, and the entry is judged. `instructions.refused_at`
  names a folder of the path that is a file, or `MANAGED` that is not a regular file, which
  `_read_plan` refuses as `image_managed_folder`; anything else at a folder of the path is not
  judged.
- **Who gets none.** The sign-in, canary, builder, image-probe, folder-preparation and account
  containers, and the shared space's.

The bind of a single file at a path the image lacks, readable with swapped ids, over an
image's own folder, and taking a rename-over at the next start, and the probe's reading of
links, are held by no test against real Podman
([tests.md](tests.md#the-container-suites)); the text that reaches a real
session is a check of [the real-Claude list](real-claude-checklist.md).

### The git folder

The same volume holds a folder, `GIT_DIR`, which every workspace of the person's
binds at `HOME/GIT_HOME` (`~/.config/git`), by its path in the volume's
mountpoint like the credentials file. It is a folder and not a single bound
file because a bound file cannot be replaced by rename, and `git config
--global` needs to write beside its file. rcman owns four files in it
(`ACCOUNT_FILES`). Two are git's (`GIT_FILES`): `config`, which git reads as its global
configuration (the commit author, and a credential helper for `https://github.com` that
only reads `credential`, after an empty `helper` that drops every helper the image or the
person listed before it), and `credential`, the GitHub token in git's credential format,
owner-only, and empty when none is stored. Two are gh's (`GH_FILES`), which gh reads there
because `GH_CONFIG_DIR` names the folder: `config.yml` (`GH_CONFIG_FILE`), which is
`GH_CONFIG` and nothing else, the version of gh's configuration, so that gh takes it as
current and never migrates the folder, a migration that rewrites it and, with a token and no
login named, fails every command for want of the account's name; and `hosts.yml`
(`GH_HOSTS_FILE`), the token for `github.com`, owner-only, and empty when none is stored
(see [backend.md](backend.md#git-in-workspaces)).

`ENSURE_SCRIPT` makes the folder and an empty `credential` as well, so the
helper always has a file to read, and `config.yml` where no name is there, never
replacing one that is: written whole into a temporary file of its own and linked into place,
so runs at once, as workspaces made outside the person's lock are, all succeed and none sees
it empty or half written. `HostRuntime.ensure_account` does the same.
`put_account(person, slot, name, data)` writes
one of `ACCOUNT_FILES` from stdin, in a container of the same kind as the others
(`PUT_SCRIPT`: no network, the person's range, removing itself), whole and
owner-only by a rename inside the folder, so a reader never sees half a file and
no copy of a token is left in a temporary one. Nothing about it needs a
workspace to be running, and the data is never in an argv. Forgetting the token
writes an empty `hosts.yml` and `credential`; git and gh in every workspace, running or not,
have no token from their next command. The helper only reads, so git never rewrites the
token; gh, with `config.yml` as rcman writes it, only reads its files too, while what its
own commands write there (`gh auth login`, `gh config set` and their kin) is replaced at
the next write of that file (see [backend.md](backend.md#git-in-workspaces)). `remove_account` removes the folder with the credentials file. A
container made without the bind, as one made before git was bound is, has no
git configuration of its person's and must be made again; rcman does not bind a
folder into a container that exists.

`HostRuntime` keeps the folder in the person's folder under `ACCOUNTS` and links
`HOME/GIT_HOME` of each workspace to it.

`exists` answers from `podman container exists`: exit 1 alone means missing,
and anything else that is not 0, exit 125 among it, is `RuntimeUnavailable`.
`exec` runs one command with stdin, for what a channel cannot carry, and runs
it once more when conmon says it could not start it (`CONMON_FAILED`), as
nothing ran then. Podman's remote exec sometimes, under load, ends with the program's
exit code and nothing of what it wrote on either stream, so in Podman the command is run
by `marked_exec`: the mounted busybox's shell writes `EXEC_MARK` on stderr, puts back the
variables it sets of its own (`SHLVL`, `PWD`, `IFS`, `OPTIND`, `PPID`, and `PATH` when there is
none) as the environment it was started with has them, so the program's environment is
Podman's, then becomes the program, a bare name looked up on the container's PATH and run by
its path (busybox's shell would run its own applet of that name), and the first mark is taken
out of the answer; one the program writes itself is its own. The lookup is Podman's for an
executable file on a PATH that is set; with no PATH a bare name is not found, and a file that
is neither a binary nor starts with `#!` is run by the shell as a script, where Podman refuses
it. An answer with no mark, whatever else Podman's client wrote on stderr, lost the program's
output, unless Podman refused it (`UNAVAILABLE`) or conmon could not start it: with `again`, which a caller gives a program that changes nothing (the
probes of an image's libc and shell, the read of `.claude.json` before a server starts), it
is run once more, and a second loss is `RuntimeFailed`; without it the answer is the exit
code alone, and nothing is run twice. A kept tail (`keep`) is not checked: its mark may be
cut off. It takes a `timeout` in seconds (default `PODMAN_TIMEOUT`);
a command that has not ended by then is `RuntimeFailed`; and a `cwd`, the folder it
runs in (without one, the host runtime's work folder and the image's own working folder in
Podman, which has no work folder before `create` has made it; a caller that needs one names it). `discard` removes a container and keeps its
volume, so that `create` makes it again on the same files; `remove` takes both.
`pull` pulls an image, never one named `localhost/...` (podman would read it as the registry
on the loopback of the machine: it is in rcman's storage or nowhere), passing on each line it prints and stopping when its `cancel`
event is set; an image the runtime already has, such as one built or loaded there, is used
when its pull fails (`USING_LOCAL_IMAGE` is said), so no registry is needed for it, and `image_facts` reads one without running it (`ImageFacts`). The host
runtime has no images: a test plants them in its `images`, and its `specs` hold the
`Spec` each workspace was last made from. git runs under the
layout's `timeout` tool (busybox's applet in a container, the host's program on
the host runtime), which ends it first; `TIMED_OUT` lists the exit statuses
that mean it did.

`HostRuntime` keeps the same interface with a folder per workspace and the
host's own programs — a person's credentials file in `ACCOUNTS` under its
folder, linked to from each workspace's, and a sign-in container a folder that
only `end_sign_in` removes — for the tests and `make screenshot`. Its stop ends what a
container's stop ends of rcman's own: the tmux server, and the shell of every channel
made to the workspace (`HostRuntime._end_channels`), once its runtime folder is removed,
so a request in flight, or one that opened its channel again meanwhile, fails as broken
rather than waiting on files the stop removed; `tests/runtime_contract.py` holds the
cases a runtime keeps: its `CASES` and `CANARY_CASES` run on the host in
`tests/test_runtime.py`, and the basic ones among them (`BASIC`) against real Podman on the
tests' engine in `tests/container/test_runtime_in_podman.py`. A `Layout` says where a runtime's
things are, as the programs in a workspace see them: the tools as argv
prefixes (busybox's applets in a container), the tmux socket and
configuration, Claude, the shell, terminal descriptions, the runtime folder that holds the
terminals' pidfiles (see [The terminal's shell](#the-terminals-shell)), and how to kill a
process group (`kill_group`: busybox's `kill` refuses a `--` that procps' needs).
`Layout.claude` is the program that runs whatever the store's `current` names, and
`Layout.claude_root` the store as the workspace sees it; `Layout.pinned(version)` is the layout
with Claude the exact file `versions/<version>`, which is what a server is started with.
A read that runs nothing of Claude's but what it needs, such as a status, goes through
`current` (`Workspaces.server` without a version).

## The channel

Starting a process in a container costs hundreds of milliseconds, too much for
polls and screen reads, so each workspace's commands go through one shell that
stays open: `podman --remote exec -i <container> busybox sh -s`. A request is
one line, the argv quoted for the shell, run with stdin from `/dev/null` and
its output streams into files of the channel's own in `RUN_MOUNT`; the shell
answers with a header — the request's nonce, the exit code and the two sizes —
and the two files' bytes. An argument with a newline or NUL is refused before
anything is sent. Requests are answered one at a time, each within its
timeout; one that is not is `ChannelTimeout`, and the channel is closed.

Closing a channel is final, and does not wait for a request in flight: it kills
the shell, and the request fails as broken (`ChannelBroken`); a request to the
channel afterwards, one whose shell the close came while it was starting among them,
is refused as sent nowhere (`ChannelClosed`), and nothing opens the channel again. A
channel is opened once more when conmon's error kept it from opening, and
when it was found dead before a request was written; a request that was
written is never sent again, since it may have run. A channel
opens when rcman first runs a command in the workspace through it, and closes
once it has been idle for `CHANNEL_IDLE_SECONDS` (`workspaces.py`): the idle closer
marks it closed only while no request holds it (`Channel.mark_closed_if_idle`), so it
kills no request in flight: one that reaches the channel afterwards is refused as sent
nowhere, and asked again (below); a workspace
whose row records no server is listed without reaching it. Whatever in rcman runs
commands in a workspace across more than one request holds no channel of its own: its
`run` finds the workspace's channel for each request (`Workspaces._channel_run`), making
one if the last was closed, and asks a request refused as sent nowhere once more of the
channel there is then, as a close between finding a channel and reaching it leaves one.
The service makes a workspace's channel (`Workspaces._channel`) without its own lock
held, since the runtime may ask the engine, and take locks of its own, to make one; of two
requests that make one at once, both use the one put in first, and the other is closed
unopened. Every close through `Workspaces.close_channel`, as a workspace's container goes or
is replaced and as the service stops, is counted, so one made while such a close came is closed
and not put in, and its request is refused as sent nowhere; the idle closer's closes are not
counted. A Pause closes the workspace's channel before the container is paused, and again under
the workspace's lock just before (see
[Pausing and resuming a workspace](#pausing-and-resuming-a-workspace)): a request in flight on a
channel whose container is paused hangs until the container is resumed or its own timeout ends
it, and a new channel to a paused container fails at once. An exec under way outside the channel
when the workspace is paused - a git verb's `Runtime.exec`, a folder's scan (`routers/files.py`)
- waits likewise until its own timeout, and the process it started in the workspace carries on
after a Resume. `LATENCY_P95_SECONDS` in
`channel.py` is what a request may cost, which the benchmark measures and reports
([tests.md](tests.md#the-benchmark)); no test holds the memory the podman client of a
channel takes.

## Streams

What needs more input, or gives more output, than a channel's request holds whole runs as a
stream: `Runtime.stream(name, argv, pidfile)`, whose standard input and output are passed on as
they come (`Stream.write`, `Stream.read`, the end of input `Stream.close_input`). On Podman it is
`podman --remote exec --interactive <container>` behind the exec's mark (`marked_exec`), and a
stream whose exec ends without the mark failed (`StreamFailed`), as its output was lost; the host
runtime runs it itself, in a session of its own.

- **The launcher** (`TRANSFER_LAUNCHER`, a fixed program the layout's shell runs with `-c`)
  writes its own id and start time from `/proc` to the stream's pidfile, `transfer-<token>.pid`
  in the runtime folder (`transfer_pidfile`), then `TRANSFER_READY` on stderr, then execs the
  program, which so keeps the id: the leader of a process group of its own, as crun makes a
  Podman exec's process, and the host runtime's in its own session. `Stream.ready` waits for the
  mark, so a stream is not taken for started before its pidfile names it.
- **Ending.** `Stream.end(run, *files)` runs `END_TRANSFER` through `run`, the workspace's channel,
  or an exec in the shared space's container: the process group the pidfile names is killed only while that process still has the
  start time written there, and the pidfile and `files` are removed; then the client here is
  killed and reaped, each step whatever the one before did. Killing the podman client alone would
  leave the program running in the container. Ending again is nothing; a stream ended so, or one that ended without its marks,
  never reads as whole (`Stream.wait`).
- **Stopping.** A container's stop ends every exec in it, a stream's among them; the host
  runtime registers each stream beside its channels, and its stop kills their process groups
  too (`_end_channels`).
- **Pausing.** A container's pause freezes every exec in it, so a Pause ends every stream of the
  workspace first (`on_pausing`, transfers.py's `end_all`, `workspace_paused`), and none starts
  while it is being paused or is paused (`_still_ready`). A new exec in a paused container fails
  at once.
- **Idle.** `Stream.read` waits at most the seconds it is given for a byte, and `Stream.write`
  as long for the program to take one (`TransferIdle`). A read or a write holds its pipe while
  it uses it, and `end` closes each only once none does, so neither uses a descriptor closed or
  given to another file.
- **A folder's zip** is a stream of the workspace's bsdtar (`Layout.bsdtar`): the tools' static
  build on Podman (`TOOLS_MOUNT/bin/bsdtar`, [installer.md](installer.md#what-workspaces-are-made-of)),
  the host's own on the host runtime, as its tmux is. `files.ZIP` is the fixed script it runs
  (backend/rcman/files.py says what it keeps and how names are passed). The top of the volume
  (`Layout.volume`) is zipped without the names `Layout.hidden` gives: on Podman the volume's
  `claude`, `home` and `containers` (`CONTAINERS`, the graphroot of
  `backend/rcman/podman/storage.conf`); on the host runtime those and what the runtime keeps
  beside them in the workspace's folder.
- **A file opened in the page** is a stream of `files.OPEN`, which sends a file only where its path
  still leads to one of the kind it was judged to be ([backend.md](backend.md#a-workspaces-files)).
- **A delete** is a stream of `files.DELETE`, which deletes nothing until a line on its input lets it,
  since the launcher starts its program at once and the audit row comes first
  ([backend.md](backend.md#a-workspaces-files)).
- **Paths in the volume** are resolved in the workspace by `files.RESOLVE`, which every script of
  `files.py` begins with: the layout's `realpath`, then the script's own tests of where the path
  went and whether it is there, since busybox's and GNU's `realpath` alike pass a path whose last
  part is missing, and fail on a missing part before it. The scripts name the layout's programs
  (`files.TOOLS`, each among `Layout.tools`), busybox's applets on Podman and the host's own on
  the host runtime.

The contract's stream, zip and resolver cases (`tests/runtime_contract.py`) hold both runtimes to
this, Podman's among the basic ones.

## A workspace's server

`claude_server.Server` runs everything in the workspace through the channel:
tmux, Claude, the reads of `/proc` and every signal, since the processes and
their ids are the workspace's. tmux runs on the workspace's own socket with
`tmux.conf` and the environment `tmux_env` gives it, its shell and terminal
descriptions the mounted ones, since a slim image has none. The server runs in
the session `SESSION`, in the window size `WIDTH` by `HEIGHT`
(`helpers/screens.py`), started through `env -i` with exactly `child_env` (`runtime.py`'s):
the workspace's `CLAUDE_CONFIG_DIR` and `HOME`, `GH_CONFIG_DIR` naming the person's git
folder (`gh_config_dir`), so that gh reads the token rcman writes there on every command and
a change of it reaches a server that runs, `DISABLE_AUTOUPDATER=1`,
since Claude would otherwise install a version of its own into the workspace,
the read-only store notwithstanding, and `BROWSER=/bin/false`, so that Claude opens no
browser: a sign-in (`claude auth login`, started with the same environment, see
[backend.md](backend.md#claude-accounts)) goes by the link it prints alone, which ends on a
page showing the code. A server keeps the environment it started with: a
change to `child_env` reaches it when it is next started or resumed, with no restart of its
container, and a terminal at its next start. rcman sets no `GH_TOKEN` or `GITHUB_TOKEN`; one a plan sets
comes first, and gh then takes it over `hosts.yml`. Its options are `server_command`'s, which
the contract tests read from the backend's source and check each is in its command's
`--help` (see [What holds rcman to the real binary](fake-claude.md#what-holds-rcman-to-the-real-binary)).

- **Signed in.** `start` asks Claude with `auth status`, and refuses with
  `claude_not_logged_in` when no account is. `Workspaces.start_server` refuses
  before that while the person has not connected their account, and seeds the
  account into the workspace's `.claude.json` (see
  [backend.md](backend.md#claude-accounts)).
- **Pinned window.** Each window is pinned to its size (`Tmux.pin`), so a terminal
  attached to the socket does not resize it; `tmux.conf` sets no global
  `window-size`, since a global `window-size manual` makes tmux 3.4's server
  exit at the next detached `new-session`.
- **Stopping.** `stop` sends Ctrl+C and waits up to `STOP_TIMEOUT` for the
  pane's process to exit; one still running is sent SIGTERM, and then SIGKILL
  to its whole process group, each followed by `END_GRACE_SECONDS`. Whatever
  the server started that is still running afterwards — found by parent from
  the workspace's `/proc` before the stop began and again before each signal,
  while the server still holds it, and still the same process by its start
  time — is killed too, so no Claude process is left, a session's command in a
  session of its own included. The pane's process is read once, and only it is
  signalled. A server still running after all that is `timeout`.
- **Starting again.** `start` on a session whose pane has exited (`remain-on-exit` keeps
  it) runs the server again in that pane (`Tmux.respawn`), under the same tmux server.
  tmux's process keeps the arguments of the `new-session` that started it, so `ps` shows
  it with the first start's command line, an older version's path included, while the
  pane's process, its child, runs the server's current command.
- **Answering.** `confirm` answers the question the server is asking, one of
  `QUESTIONS` in `helpers/screens.py`, after `ANSWER_PACE_SECONDS`, and once more if Claude asks
  the same question again because the answer was too fast. It is done once the
  state is no longer the question that was asked, so an answer to the trust
  question that lands on the Remote Control question is accepted.
- **Unrecognised screens.** A screen in transition matches no known state, so
  a verb that waits reports `unrecognised` only once it has lasted
  `UNRECOGNISED_GRACE_SECONDS`.

### The terminal's shell

The **Terminal** tab's shell (backend.md's [The terminal](backend.md#the-terminal)) is started by
`Runtime.terminal_argv(name, layout, pidfile)`, with a pty of rcman's own as its standard
streams. It crosses no boundary the workspace's server does not: it runs as the container's own
user - root of the person's range in the default image, the plan's user in a workspace made from
a devcontainer.json (see [The user](#a-repositorys-devcontainerjson)), rcman's own on the host
runtime - and rcman adds no restriction and takes none away.

- **The pty's owner.** `setsid --ctty` (util-linux's) comes first, so the pty is the
  controlling terminal of what it starts: ^C, job control and a resize (`TIOCSWINSZ`, which
  sends SIGWINCH) reach the shell, with nothing run between fork and exec.
- **In Podman** it starts `podman --remote exec --interactive --tty --detach-keys=
  --workdir=<work> <container>`, so the shell has a tty of the container's own, which the
  client, the pty's controlling process, passes everything to and resizes; with no detach keys,
  ^P^Q reach the shell. The client ends with the shell's exit code, as `podman exec` does with
  the command it runs, which is how the terminal's `exit` frame has it. The host runtime starts
  the launcher itself.
- **The launcher** (`TERMINAL_LAUNCHER`, a fixed program the workspace's shell runs with `-c`,
  through `env -i` with exactly `child_env` and the terminal descriptions, `TERMINFO`, where the
  layout has them) goes to the work folder, writes the shell's id and its start time from
  `/proc` to the pidfile, and execs the user's shell from the image's passwd, or the layout's
  shell where that names none it can run or names `nologin` or `false`, as an interactive shell
  (`-i`, not a login shell), and `SHELL` naming it.
- **Pidfiles** are `TERMINALS/<token>.pid` in the runtime folder (`RUN_MOUNT`, a tmpfs, in a
  container; `run` of the folder on the host runtime), one per terminal. The processes of the
  workspace are read through the channel, each `/proc/<pid>/stat` by itself with its path and a
  NUL after each, since a program's name may hold a newline (`terminals.process_table`). A
  process is one of the workspace's, to be signalled, while its state is not Z, or is Z with
  other threads still running, which is how a process whose first thread has ended reads
  (`terminals.processes`). A pidfile counts only while it is what the launcher writes, two
  bounded numbers, and names the leader of its session by its start time, as the processes are
  read just then; anything else signals nothing. Ending a session sends its processes SIGHUP,
  then SIGKILL (`end_leader`); once the leader has been seen, the session is its own while it
  lasts, as the kernel gives a session's id to no other process while any process is in it. A
  terminal's own cleanup ends the session of the leader its pidfile named when it opened even
  when that leader has ended already, as closing the pty ends it; nothing else ends a session
  whose leader is gone. A process that left the session is left.
- **Sweeping.** What earlier terminals left is ended each time a terminal opens on the
  workspace, and, for a container that ran on while rcman did not, by `_restore_workspace`
  through `on_kept_running`: every session whose pidfile is not a live terminal's and whose
  leader still runs (`terminals.sweep`). A container that stopped lost its tmpfs, and its
  processes with it.
- **Stopping.** A Stop calls `on_stopping` before the container stops, which ends the terminal
  with `workspace_stopped` (see
  [Stopping and starting a workspace](#stopping-and-starting-a-workspace)); the stop ends what
  is left, and the tmpfs that holds the pidfiles goes with it.
- **Pausing.** A Pause calls `on_pausing` before the container is paused, which ends the
  terminal with `workspace_paused`, its session included, while the container still runs (see
  [Pausing and resuming a workspace](#pausing-and-resuming-a-workspace)); no terminal opens on a
  paused workspace.
- **Deleting.** `_remove` calls `on_removing` before the container goes, which ends the
  workspace's terminal through its channel; on the host runtime, whose removal ends only tmux
  and the channels' shells, that is what ends the terminal's shell.

### The version a server runs

`Workspaces.start_server` pins the server to a Claude Code version before it runs: it takes
the approved version, records it as the row's `claude_version` and starts the server with
`Layout.pinned` of it, so that approving another version changes nothing of a server that
runs (the rules and the pruning are [backend.md](backend.md#claude-code-versions)'s). The
record stays until the server is stopped or forgotten, and a start that leaves nothing running
clears it; a server whose state cannot be read keeps it. A restore starts servers the same
way, so after a reboot they run the version approved then. The version a server runs is
its row's `claude_version`, or the pane's process (`#{pane_pid}`), never the tmux server's
command line (see "Starting again" above).

### Server states

`classify` in `helpers/screens.py` turns a server's screen and exit status into
one of these states. Its screen patterns are held to every fixture and
every observed screen (see [fake-claude.md](fake-claude.md)) by
`tests/test_screens.py`.

| State | Meaning |
|---|---|
| `starting` | The server has printed nothing yet |
| `trust_prompt` | Claude asks whether to trust the folder; answer with `confirm` |
| `remote_control_prompt` | Claude asks whether to enable Remote Control, until it is enabled for the account; answer with `confirm`. `y` starts the server; after `n` Claude exits and asks again next time (as Claude Code's documentation says; not observed), and the server is then shown as its screen and exit status say: `exited` unless Claude prints one of the screens that end a server and are recognised as such (what it prints is not observed) |
| `connected` | The server is up; no session has attached yet |
| `ready` | A session is attached; `session_name` and `environment_url` are set |
| `stopped` | Stopped with its sessions preserved; `start` or `resume` brings them back |
| `trust_declined` | The trust question was answered no; the server ended, and `start` starts it again |
| `logged_out` | Claude refused because no account is signed in; `start` starts it again |
| `exited` | The server ended in a way not listed above; `exit_code` and `screen` are set |
| `reconnected` | A live screen of Claude's log, the last line saying Remote Control has reconnected. Above the log may be the text Claude showed at its start, its questions answered: when the screen begins with Claude's first line, the wording before the first answer is free; from there on, and on a screen that begins elsewhere because the pane scrolled, every line is a log line, an answered question or one of `STARTUP_LINES` (`helpers/screens.py`). An unanswered question or any other line makes it `unrecognised`. `screen` is set |
| `unrecognised` | A live screen that matches no known state; `screen` is set |

## Forwarded ports

A workspace's forwarded ports are its plan's `ports` (`devcontainer.Plan.ports`, see [A
repository's devcontainer.json](#a-repositorys-devcontainerjson)). The forwarding server
(`forward.py`, see [backend.md](backend.md#port-forwarding)) reaches one through this transport;
this is the transport, and what cleans up after it.

- **The relay.** `Runtime.port_argv(name, port, pidfile)` is what relays one connection to
  `port` on the workspace's own loopback: its standard input goes to the port and what the port
  answers is its standard output. Both runtimes run the layout's busybox (`Layout.busybox`, the
  mounted one in a container, the host's on the host runtime; a path of `BUSYBOX_PATH`'s
  characters, since it is written into the script) running `RELAY_SCRIPT` with `sh -c`
  (`relay_shell`; on the host runtime under busybox's `setsid`, `relay_command`). The script
  writes its shell's id to the pidfile, then runs `cat` of its input into `nc 127.0.0.1 <port>`.
  When either ends - `cat` once its input has ended, whether its client closed it, was killed or
  crashed, or `nc` once the app has closed its side - it removes its pidfile and `kill 0` ends
  the relay's process group, the other with it, so a relay outlives neither side and leaves its
  pidfile only where it is killed. The shell leads a session and process group of its own, which
  holds the relay alone. On Podman it is `podman --remote exec --interactive <container>`, as
  the container's own user, and the exec's process leads a session of its own in the container
  already, as crun, the OCI runtime, makes it, so it runs no `setsid`: busybox's `setsid` forks
  where what runs it leads a process group, its parent exits at once, the exec ends, and the
  client sees the relay end before anything has crossed. The host runtime runs it itself, under
  `setsid`, reaching the host's own `127.0.0.1`: there `setsid` runs the shell in its own place,
  without a fork, since what starts a relay never starts it as a process group's leader. A
  relay's exit code carries no meaning. A port that is not one, a pidfile that is not a relay's,
  and a layout without a usable busybox are refused.
- **What it cannot carry: a half-close.** The relay ends as soon as its input does, so a client
  that ends its sending side and then waits for the answer has the relay ended before the answer
  arrives, and the bytes it sent that are still in the pipe between `cat` and `nc` when the
  input ends are dropped. What reaches a port through a relay must therefore close the relay's
  input only once it no longer needs to send through it - after the app's answer has been passed
  back whole, or once the app has closed its side - which the forwarding server keeps: it closes
  a relay's input only after the answer it passed back is whole (`_release`), once the app has
  closed, or, for a WebSocket whose browser has gone, after `SPLICE_DRAIN_SECONDS` in which the
  app may close first; a browser's own half-close stops at Caddy and the server.
  It also starts no relay until the restore at rcman's start is done (`Workspaces.restored`),
  because the restore sweeps every running workspace and would end a relay started meanwhile,
  and starts each relay as a child that leads no process group (an asyncio subprocess with no
  session of its own). A client that vanishes without closing its connection, such as a browser
  leaving a WebSocket without a close frame, ends the relay when its input is closed, and what
  it had sent that was still in that pipe is lost with it. The alternative that would carry a
  half-close - ending a relay by its pidfile, with a second exec, when each connection ends - is
  recorded for revisiting in [the decision on the
  relay](https://github.com/mollyjester/claude-rc-man/issues/140#issuecomment-6392703184); it
  would leave relays after a crash of rcman until the next sweep.
- **Pidfiles** are `forward-<token>.pid` in the runtime folder (`FORWARD_PIDFILE`, made by
  `forward_pidfile`): `RUN_MOUNT`, a tmpfs, in a container, so they go with its stop; `run` of
  the folder on the host runtime. A relay removes its own as it ends, so only a relay that is
  killed, or the folder's own writers, leave one for the sweep.
- **Sweeping** (`forwards.sweep`) is the backstop for a relay left anyway: two fixed scripts
  through the workspace's channel, one run each. The first lists the pidfiles that are files and
  not empty, reads at most `MAX_PIDFILES` of them, each by its first `MAX_PIDFILE_BYTES` alone,
  removes those beyond the bound and those that are links as it meets them, and prints every
  process's `/proc/<pid>/stat` and the argv (`/proc/<pid>/cmdline`, at most `MAX_CMDLINE_BYTES`)
  of each process a pidfile names, read once and written in hexadecimal by `od` in the same
  pipe: the sweep keeps no file of its own in the runtime folder, which the workspace can write
  in, and a process that ends or changes its argv meanwhile leaves nothing to disagree. A
  pidfile is acted on only while it holds exactly an id and a newline, as `echo $$` writes one,
  naming a process whose argv is exactly that of the shell of the relay that writes that pidfile
  (`forwards.is_relay`); then that shell and every process descended from it, by their parents
  in the stat, are ended, never a process group. The second script sends SIGKILL, in one
  command, to each of those processes that still has the start time it was read with, so a pid
  the kernel has given again is not signalled, and removes the pidfiles that were read. A
  pidfile naming anything else, or no process, signals nothing and is removed; an empty one,
  which a relay that has just started has not written yet, is left and does not count toward the
  bound; what cannot be read whole acts on nothing. An accepted risk: a pidfile the workspace
  replaces with a fifo, or a link to one, between the checks and the read can stall its own
  sweep until the channel's request times out; meanwhile a deletion's sweep holds the
  workspace's lock, and a restore's one of the restore's places. `Workspaces.sweep_forwards`
  sweeps a workspace whose container is there and runs, logging a failure and never raising: in
  `_remove` before the container goes, in `_switch` before a rebuild replaces the container, in a
  Stop before the container stops, in a Pause before the container is paused, and in
  `_restore_workspace` for a container that kept running and for one it started; and the
  forwarding server sweeps every workspace it started a relay in as it stops, after closing its
  relays and before the channels close. A sweep ends every relay of its workspace: in `_remove`
  and `_switch` the workspace's forward sessions have been ended just before (`on_removing`,
  `on_rebuilding`), in a Stop by `on_stopping` and in a Pause by `on_pausing`; at the restore
  none can have started. A server's stop sweeps nothing:
  forwarding follows the container, whose apps a server's stop leaves running. On the host
  runtime, whose removal ends no relay, the sweep is what ends one.

## The canary

`Runtime.run_canary(directory, name, version)` tries a candidate Claude Code version: the file
`CANDIDATE` in `directory`. It runs the checks of `helpers/claude_canary.py` (which are
`helpers/claude_checks.py`'s) and returns the ones the candidate fails, each with its report;
empty means it passes them all. `ClaudeVersions` runs it for a version never approved before and for one approved before that left the store (an earlier approved one still in the store is approved again without it), and never for a version marked as failed, which is refused before it (see [backend.md](backend.md#claude-code-versions)); a candidate that fails it is refused with `claude_checks_failed`, which names it and the approved version the workspaces stay on, if any, and is not marked as failed. These are the checks that hold rcman to the real `claude`: the contract tests run them against the installed one ([fake-claude.md](fake-claude.md#what-holds-rcman-to-the-real-binary)). A canary that could not report (it did not start, did not
finish in `CANARY_SECONDS`, or printed something else) is a `RuntimeFailed`, which says nothing
about the candidate. `end_canary` removes the container.

`PodmanRuntime` runs it as a throwaway container from the default workspace image, in the
builder's uid range (`Workspaces.builder_slot`, which `ClaudeVersions` passes as `slot`;
`people.BUILDER_SLOT` unless a test engine gives another), labelled `LABEL_CANARY` only so that no restore
takes it for a workspace's: no network, a read-only root with a tmpfs home, all capabilities
dropped, no new privileges, and mounted read-only only the candidate's folder and rcman's
helpers; one left from before is removed first. The checks need `python3` in the image. Whether
the real binary needs no network for them is a check of
[the real-Claude list](real-claude-checklist.md); if it does, the canary would have to use the
workspace network. `HostRuntime` runs the same program with the host's interpreter and a
clean environment, or a test's `canary_script`. The cases for both are `tests/runtime_contract.py`'s.

## A repository's devcontainer.json

A workspace made by cloning is read for a `devcontainer.json` after the clone
(`Workspaces._configure`), and any workspace at its rebuild (see [Rebuilding](#rebuilding)); what rcman honours, ignores and refuses, key by key, is
`devcontainer.POLICY`, and [the administrators' page](../docs/devcontainer.md) holds
the same table, which a test keeps equal. The pure module `backend/rcman/devcontainer.py`
holds the reader (`read`, through the workspace's `exec` in its work folder: a link is
never followed, the size is capped, no content reaches a message), the JSON-with-comments
parser, the policy, the plan (`plan`: the entries of the image's `devcontainer.metadata`
label, then the file's own, merged) and the parsing of an image's passwd and group files.

- **Order.** Read and check the file (`check`: refusals before anything is pulled or built;
  a file with no image, no Dockerfile and no features is `Checked(image=None, build=None)`,
  with features `no_image`, and with a `build`, `context` or `dockerFile` that names no
  Dockerfile `build_without_dockerfile`);
  pull the image (`Runtime.pull`, its lines in the log; for a file with neither, the step
  `devcontainer.DEFAULT_IMAGE_USED` and then `settings.workspace_image` through the same
  `Workspaces._pulled`, never pulled for a `localhost/` name, its id pinned in the plan as
  any image's), or for a file that builds one build
  it (see [Building an image](#building-an-image)); read the image without running it
  (`Runtime.image_facts`: a container made and never started, `podman cp` of the passwd and
  group files, which is stopped at `PODMAN_TIMEOUT` or when the workspace is deleted, and in
  which only podman saying the file is not there means the image has none: any other failure
  fails the reading, so a user is never reported missing because a copy merely failed; the image's labels, user and environment; and what it has at Claude Code's managed path, see [Workspace instructions](#workspace-instructions)); refuse an image that carries a label beginning `rcman.` (`image_labels`) or whose managed path cannot have the instructions bound over it (`image_managed_folder`); make the plan; store it in the
  row's `environment`; close the channel, `Runtime.discard` the container (the volume
  stays) and make it again from the image as the plan's user; check libc (an image on
  musl is refused) and git; run the create commands. The workspace stays `creating`
  until all that is done. The plan holds the image's id and, for a pulled one, its digest
  (`ImageFacts.id`, `digest`); the container is made from the id (`Spec.image_id`).
- **Failure.** A `devcontainer.Refused` - a refused or unknown key, a file that cannot
  be read or parsed, an image that cannot be pulled, built, read, used or run - fails the workspace
  with a message from `problems.DEVCONTAINER_MESSAGES` and removes its container and
  volume, leaving only the failed row; a runtime that cannot be reached meanwhile is not a
  refusal, and fails the workspace in plain words (`runtime_gone`) and keeps them. A lifecycle
  command that fails or takes too long
  fails the workspace with its exit code and the tail of its output, and keeps the
  container and volume for the person to look at or rebuild. The row's `failure` records the
  kind of a failure that keeps the volume and the work in it (`workspaces.RECOVERABLE`:
  `hook_failed` and `hook_timeout` from the `HookFailed` `_run_commands` raises, and the
  `image_gone`, `built_image_gone` and `default_image_gone` of `_image_gone`); every other
  failure - a clone, a refusal, a restart while being made - leaves it null.
- **The digest.** `devcontainer.digest` is a sha256 of the place the file was found in, its
  bytes and, for a file that builds from a Dockerfile (`dockerfile_of`), the Dockerfile's bytes,
  read by `read_path`: the reader's rules (no link on the way, `MAX_BYTES`, `READ_SECONDS`)
  for any path in the work folder, with refusals of its own (`DOCKERFILE_REFUSALS`); no file at
  all is `NO_FILE_DIGEST`. `_read_plan` makes it as it reads the file, and `_configure` stores
  it in the row's `devcontainer_digest`, for no file too; a rebuild stores it at its commit. It
  does not cover the rest of the build's context, the repository's own features or a tag that
  names another image by now. `Workspaces.devcontainer_changed` (`GET
  /api/workspaces/{id}/devcontainer`) reads it again through the channel
  (`devcontainer.current_digest`, with `_channel_runner` changing to the work folder) and
  compares; it asks nothing of a workspace that is not ready, is being rebuilt or worked on,
  has no container, or was cloned and has no digest (`devcontainer_digest` null), and answers null
  for those and for a file that cannot be read or is refused. One with no `source` and no digest,
  as it is until its first rebuild, is compared with `NO_FILE_DIGEST`: no file was ever applied.
- **The user.** The plan's user is the image's user for `remoteUser`, else
  `containerUser`, else the image's own. `PodmanRuntime._ids` swaps the user's uid and gid
  with root's in the person's range, so that the user owns the volume, the shared
  credentials file and the git folder as root does in the person's other workspaces;
  `Spec.user` is passed as `--user` (a name or a number keeps the user's groups;
  `uid:gid` does not, so the groups are added with `--group-add`). The folders beside
  the mounts are made first by the ordinary map's root, since Podman would make them as
  the container's root, who in a swapped map is not the user. `HOME` stays the workspace's
  home.
- **The environment.** The image's own variables (but its `PATH`, kept as `image_path`, and
  the names in `devcontainer.RESERVED_ENV`) come first, then `containerEnv`, the container's;
  with `remoteEnv` it is what
  `Layout.env` holds for the workspace (`Workspaces._layout`), and so what git, tmux,
  Claude and the lifecycle commands get besides rcman's own variables.
  `devcontainer.RESERVED_ENV` are the names rcman sets itself that a file may not set, and no
  file may set a name that moves git's configuration from the git folder (`moves_git_config`:
  `XDG_CONFIG_HOME` and the `GIT_CONFIG` ones); an image's are not taken, `Layout.for_plan`
  drops them and so does `Repository.env`. `Layout.for_plan` drops `GH_CONFIG_DIR` too, from
  a stored plan that holds it, but not `CLAUDE_CONFIG_DIR`, which `RESERVED_ENV` refuses only
  when a plan is made. `Workspaces._hook_env` sets both after the plan's variables, so that
  no plan moves them, as `runtime.child_env` does for Claude's server: lifecycle commands have
  Claude's configuration folder and gh's as Claude's server has them, and a `claude mcp add`
  in a `postStartCommand`, say, configures the workspace's Claude.
  `LANG`, `LC_ALL` and `BROWSER` a file may: rcman sets each in only some of its programs
  (`LANG` for tmux and Claude, `LC_ALL` for git, `BROWSER` for Claude), and there its value
  comes after the file's and wins; everywhere else, lifecycle commands included, the file's is
  used. `PATH` may be set, with the folders of rcman's own programs (`path_prefix`: Claude's
  and `PODMAN_BIN`) kept first. Without a `PATH`
  of the file's, the image's is used.
- **Ports.** `forwardPorts` and `portsAttributes` are honoured: read into the plan's `ports`
  (`devcontainer._ports`), whatever the forwarding setting, and a value of the wrong kind in
  either is refused as any other is. Once the plan is made, the steps name its ports, each with
  its label (`forwarded_step`, `FORWARDED_PORTS`), in words true whether forwarding is on or
  off. How they are forwarded is in [Forwarded ports](#forwarded-ports) and
  [backend.md](backend.md#port-forwarding). A port is a whole number of one, or `localhost:` and
  one in decimal with no leading zero; another host's port is refused. The ports are the
  entries' and then the file's, each once, at most `MAX_FORWARDED_PORTS` (`too_many_ports`, for
  the file alone in `check` and for the merged ports in `plan`). A port's `label` is taken from
  a key of `portsAttributes` that is one port written so, the last one given winning; `protocol:
  https` is refused (`port_https`), `IGNORED_PORT_ATTRIBUTES` are ignored by name, any other
  attribute is refused as unknown, and `otherPortsAttributes` is never read. A plan stored
  before ports were planned has none.
- **The image's name.** `image` must be a plain registry reference, `[host[:port]/]path[:tag]
  [@digest]`, as written: no variable in it (it is the name that is pulled), and nothing
  that podman would read as a transport or a file (`docker-archive:`, `oci:`, `dir:` and the
  like), and no name that holds `BUILT_REPOSITORY` or is bare hexadecimal (`HEX_ID`), which
  Podman would take for an image built for a workspace or for any image by its id. Nor a
  registry on this machine or its network (`_on_a_registry_of_this_machine`): a pull runs in the
  host's network, where loopback and private addresses are the host's own services. A host that
  is `localhost` with a port, a loopback, private or link-local address (also in the old forms a
  resolver reads), or a name ending in one of `LOCAL_SUFFIXES` is refused; a name that resolves
  to such an address cannot be told without resolving it. `localhost/name` with no port names an
  image of rcman's storage, and `PodmanRuntime.pull` never pulls it.
- **Commands.** `Workspaces._run_commands` runs each command in the work folder, as the
  container's user, under the `timeout` tool with `HOOK_TIMEOUT_SECONDS`, with exactly
  `_hook_env`; a string by the image's `/bin/sh` or else the mounted busybox's shell, an
  array as a program. Only the last `HOOK_KEEP_BYTES` of each of a command's output streams
  is ever held (`exec`'s `keep`). The create commands run when the container is made: in
  `_configure`, again in a rebuild's `_make_new` and its rollback (`_roll_back`), and in a
  restore that settles a rebuild cut short while its container was replaced
  (`_create_commands_again`). `Plan.create_commands` ends with `postStartCommand`, so it runs
  there too. A failing one is a `HookFailed`: in `_configure` the row keeps its `kind` as its
  `failure`, from `_make_new` it rolls a ready workspace's rebuild back (`_roll_back`) and
  keeps a failed one failed, its `kind` the `failure` (`_recover`), and in `_roll_back` and
  `_create_commands_again` it is only logged. `postStartCommand` alone (`_start_commands`) runs
  again after every start or re-creation in a restore, before that workspace's server is
  started, and its failure there is only logged. A container
  that kept running through a restart of rcman is not started, so nothing runs.

## Building an image

A file with `build` or `features` is built by `Workspaces._built` instead of pulled; the
administrators' account of it is [the building section of the devcontainer
page](../docs/devcontainer.md#building-an-image).

- **The builder.** `PodmanRuntime.build_image` runs one container, `rcman-build-<id>`
  (`builder.builder_name`), from `PodmanConfig.builder_image` (`RCMAN_BUILDER_IMAGE`), with a
  volume of the same name for its Podman's storage, both labelled `LABEL_BUILDER`.
  `builder.run_argv` is the argument list, with the slice of the person who asked for the build
  as its cgroup parent unless `PodmanConfig.slices` is off (see [Limits](#limits)): the uid
  range of `Workspaces.builder_slot` (`people.BUILDER_SLOT` unless a test engine gives another),
  which no person has and `_ids` maps like any other slot, never
  rcman's own; the network of a workspace (`PodmanConfig.network`); `SYS_ADMIN` and nothing
  else added, no device, so that the Podman inside mounts overlay itself (native overlay, its
  `storage.conf` naming no mount program); no `--privileged`. The
  installer reserves the range (see [installer.md](installer.md)) and builds the image from
  `installer/builder`.
- **In.** `_copy_in` streams the workspace's files from the workspace's container to the
  builder through rcman, as a tar archive (`builder.source_argv`, `sink_argv`): the top
  folder's git folder is left out on the sending side, the builder's tar being unable to
  exclude, and the files are the builder root's. The count of bytes is capped by
  `MAX_CONTEXT_BYTES`, checked before the CLI runs.
- **What the CLI gets.** `devcontainer.build_config` writes `BUILD_CONFIG_NAME` beside the
  file's own configuration, holding `BUILD_KEYS` only, since the CLI neither refuses nor
  reports what it does not know and the label would otherwise carry the file's own entry. It
  is run with `builder.cli_argv` in an environment of nothing but `PATH`.
- **Out.** The label is read in the builder and `devcontainer.check_metadata` holds each
  feature's entry to the policy, naming the feature, before the copy: `_stage` saves the
  image by id (`ARCHIVE_FORMAT`) in the builder into a private staging folder
  (`STAGING_PREFIX`) under `PodmanConfig.scratch_dir`, the database's parent folder by
  default, through `builder.pump`, which counts bytes, is capped by `MAX_IMAGE_BYTES` and
  `COPY_SECONDS`, and is killed by `cancel`; its stops signal both commands through pidfds
  held from their start, so it never signals a pid that has been reaped, and may have been
  given again. `builder.repack_archive` then makes the archive that is loaded (`_load`,
  `podman load -i`) from the saved one, which is removed: `verify_archive` accepts it
  first - no part of an OCI layout (Podman reads that before a docker-archive and applies
  the names its index carries), one image, no names, the configuration's hash equal to the
  id, the configuration listing as many layers (`rootfs.diff_ids`) as the manifest, the
  manifest, configuration and layers as plain files with plain headers (a size field that
  Python's tar and Go's read differently is refused) - and only the manifest (written again,
  with no names), the configuration and the layers are written to the new archive; the other
  members, a docker-archive's legacy folders among them, are read past and not carried over.
  Each layer is hashed as it is copied and refused unless its bytes are the digest the
  configuration lists: the storage takes a layer it already has by that digest without
  reading the archive's bytes for it. Nothing is extracted. A build holds `_naming` from the
  reading of rcman's own names (the default image's, the builder's and every `built_name`)
  to the naming of the new image; after the load `_hold_names` finds each still on the image
  it was on, puts back by id any that moved, takes every name off the new image, and refuses
  the build (`build_image_refused`) if anything was wrong. The image is tagged
  `built_name(id)`, one for each workspace; one loaded and not kept is removed by its id,
  and the staging folder always. The restore, and the end of a build when no other build
  runs, clear every staging folder (`_clean_staging`); while a build runs only those old
  enough that no build can be using them go. Feature `containerEnv` is in the image's
  environment, not the label, so the plan has it through `image_facts`.
- **Cleanup.** A `finally` removes the builder and its volume, and the image too unless it
  was kept; `remove_build` is also what a deletion calls, which ends a build in progress
  (killing the CLI's client would not). `Workspaces._remove_orphan_builds`, a step of the
  restore, removes `builders()` and `built_images()` that no workspace being made or stored
  plan needs, and every `next_images()` of a workspace no rebuild is under way for.
- **Two names.** An image built for a workspace is `built_name(id)`, tagged `BUILT_TAG`, which
  its container is made from; a rebuild builds as `built_name(id, NEXT_TAG)`
  (`BuildRequest.tag`), which a build never touches the other tag of, and `promote_build(id)`
  then, under `_naming`, tags the next image as the built one and untags the next name; it can
  be called again after a promotion that ended part way. `workspace_of_built_name` reads
  either tag, `built_images()` lists the `BUILT_TAG` ones and `next_images()` the others, and
  `remove_build(id, image=True, image_tag=...)` removes one of them by its name, never by force
  and never by id. Deleting a workspace removes both (`_remove`, `_clear`), and the collection
  keeps both names of every workspace. `HostRuntime` does not refuse to remove an image a
  container is made from, as Podman does.
- **Failures.** `BuildFailed` carries the redacted end of what the builder said and, where
  the runtime knows it, a `kind`; otherwise `builder.explain` finds the cause in the words
  (`CAUSES`), and `Workspaces._build_refusal` makes the `devcontainer.Refused` from
  `problems.DEVCONTAINER_MESSAGES`. A refusal or failure removes the builder, the volume and
  the image, and the workspace's container and volume.
- **Places.** `Workspaces._build_places`, of `MAX_BUILDS` read when the service starts, holds a
  build from its start; one that waits logs `WAITING_FOR_BUILD` and waits on `_changed` (see
  [The workspaces' condition](#the-workspaces-condition)), woken by a place given back, its
  deletion (its `cancel`, which `_stop_working` sets, the watcher among the callers) or rcman
  closing, when it raises `Closing`: the workspace is left as it is, `creating` or in
  `preparing`, for the next start to finish (see [Restoring](#what-rcman-keeps-and-brings-back)),
  or removed if it was deleted meanwhile.
- **Restoring.** A plan whose image is one rcman built (`workspace_of_built_name`) is
  never pulled: if `built_images()` lacks it, the workspace fails with the
  `built_image_gone` message.

## Rebuilding

`Workspaces.rebuild` (`POST /api/workspaces/{id}/rebuild`, see
[backend.md](backend.md#workspaces-and-servers); the administrators' account is
[Rebuilding a workspace](../docs/devcontainer.md#rebuilding-a-workspace)) makes a workspace's
container again on its volume from what the devcontainer.json in its work folder asks for
now. It never goes through `_make` or `_configure`, whose refusal calls `_clear` and removes
the volume; it shares their smaller steps (`_read_plan`, `_pulled`, `_built`,
`_wait_for_build`), which take a `report` that writes to the row's `rebuild_log` instead of
`log`.

- **Admission.** `rebuild_refusal` is the one test, which the listing's `rebuildable` uses too:
  refused while an upgrade of rcman is under way (`rcman_upgrading`), before the restore is
  done (`rcman_starting`), while the workspace is being made or deleted (`workspace_not_ready`),
  while it is being stopped, started or paused (`workspace_stopping`, `workspace_starting`,
  `workspace_pausing`; see
  [Stopping and starting a workspace](#stopping-and-starting-a-workspace)), while it is paused
  (`workspace_paused`; see [Pausing and resuming a workspace](#pausing-and-resuming-a-workspace)), or
  anything works on it (`_working`, `_making`, a `rebuild_state` set: `workspace_rebuilding`); a
  ready workspace needs its container (`rebuild_no_container`,
  from `Runtime.exists`); a stopped one its volume, and is started first (see
  [Stopping and starting a workspace](#stopping-and-starting-a-workspace)); a failed one needs a `failure` in `RECOVERABLE` and its volume
  (`Runtime.has_volume`), else `workspace_not_ready`. Whether it was cloned (`source`) does not
  matter: one that was not is read for a file as any other, and is made from the default image
  where it has none. Nothing but this request of its person's begins a rebuild. What the row says is looked at first
  (`_rebuild_refusal_by_row`), and the runtime asked only about a workspace that passes it: the
  listing asks `Runtime.labelled()` once for every container instead of `exists` for each
  ready one, and `has_volume` for each stopped or failed one that passes. The
  route needs `confirm` (`rebuild_confirm_required`). The runtime's part is asked before any
  lock; the row's part again, and the write of `rebuild_state = preparing`, under `_images_lock`
  and the workspace's lock, so that an upgrade's admission, which holds the images' lock, and
  the rebuild each see the other: `rcman_upgrade._reason` gives `rebuilding` while
  `any_rebuilding()` finds a phase in a row - but, once the restore is done, not a ready
  workspace in `switching` that no thread of the service works on (`_left_in_switch`): the
  upgrade's restart puts it back as `settle_left_over` would. The thread is kept in `_making`
  (see [The workspaces' condition](#the-workspaces-condition)), so restore, the orphan removals
  and the collection leave the workspace to it.
- **Preparing** (`_prepare`, under `_working_on` and no lock): the file is read in the old
  container, checked, and its image pulled or built as `NEXT_TAG`; the image read and the new
  plan made, or, for no file, `default_image_id()` taken (none refuses with
  `default_image_gone`). Any refusal or failure only writes `rebuild_error`, in the words of a
  rebuild (`problems.rebuild_advice`), and removes the next image by its name; the container,
  the volume and the old image are untouched. A pulled image is never removed here: the
  collection removes it once nothing names it.
- **Switching** (`_switch`): under the workspace's lock the phase becomes `switching`, from
  which `ready()` refuses `workspace_rebuilding` (git, the servers' verbs, the terminal), the
  listing reads no server and `pinned_servers` and `running` count it without reaching it; the
  server, if tmux says it runs, is stopped with `Server.stop` - never `stop_server`, so
  `wanted` is left as it is - and `claude_version` cleared. A server request that passed
  `ready()` before and reaches the lock after is refused there too: `start_server`,
  `stop_server`, `forget_server` and `confirm` look at the phase under the lock
  (`_not_switching`). Then, without the lock, `on_rebuilding` (terminals.py ends the terminal,
  and transfers.py the transfers, with `workspace_rebuilding`) and the channel closed;
  `_replace` ends the container's Docker daemons, each stopping its containers
  (`_stop_daemons`, see [Containers in a workspace](#containers-in-a-workspace)), outside the
  rollback, a failure only logged, and discards the container, the first step whose failure, of
  whatever kind, is rolled back. `_recover` ends them the same way before each discard of the
  container it read the file through. `_make_new` makes the new
  container from the plan as built (a built image by its next name, and by id), with `_made_for` after it, which removes
  the container and volume of a workspace deleted meanwhile; checks libc and git; runs every
  create command, then `postStartCommand`. No lock is held through these, nor the person's
  lock taken while a workspace's is held.
- **Commit** (`_commit`): one write under the lock stores the plan by the built image's
  `BUILT_TAG` name (`_Prepared.stored`), the default image's id where there is no plan (else
  null), the digest, and `rebuild_state = promoting`; `_promote` then moves the built name
  (`promote_build`), or removes the old built image by name where the new plan is not built;
  only then is the phase cleared, and the channel closed again. A promotion that fails leaves
  `promoting`, which the service's periodic look (`settle_left_over`, every
  `IDLE_CHECK_SECONDS` once the restore is done) finishes for a row no thread of its works on,
  and the next restore otherwise. Holding no lock, `start_server` starts the server again
  if it ran before the switch (a start: `resume` needs the old tmux session, which is gone);
  one that does not start is logged, and the restore starts it, `wanted` being still set.
- **Rollback** (`_roll_back`): a failure while switching discards the new container, makes
  one again from the stored plan or the workspace's `image_id`, runs the old create commands
  and `postStartCommand` (a failing one only logged), starts the server again if it ran, and
  writes `REBUILD_MESSAGES["rolled_back"]`
  with the cause (a refusal's words, or a command's name, exit code and the tail of what it
  printed, never the file's content). One that fails, and a failure nothing foresaw once the
  phase is `switching` (`_rebuild_failed`), leave the workspace ready in `switching`
  (`_left_to_put_back`): `ready()` refuses its server, git and terminal, no rebuild is offered,
  the row's `server` is cleared (no server runs; `wanted` stays, so the restore starts it), and
  `rollback_failed` with the cause is its `rebuild_error` and the last line of its
  `rebuild_log`, which the page shows while a phase is set. The service's periodic look
  (`settle_left_over`) puts it back as the restore does (see Restarts), each in a thread of its
  own (`_putting_back`), and tries again at the next look while that fails; the restore at a
  start does the same. Once done, the error becomes `put_back_later`, the cause kept, and the
  server is started again if `wanted`. A failure nothing foresaw while preparing writes
  `MESSAGES["workspace_failed"]` as the rebuild's error; in a failed workspace it adds it to the
  steps, keeping `error` and `failure`.
- **Recovery** (`_recover`): a failed workspace is read through its own container, started if
  it stopped, or through one made from the current default image on its volume, which its row
  does not record; then the same steps, with nothing to stop; the commit also makes it
  `ready`, clearing `error`, `failure` and `log`. A refused file is told in the words of a making
  where it was cloned, and of a rebuild (`problems.rebuild_advice`) where there is no repository to
  push to. A failure keeps it `failed`, with the new
  cause in `error` and the kind of a failed command, else the old kind, in `failure`, so it can
  be rebuilt again; nothing is put back, `_clear` is never called and the volume stays; the
  container stays only after a create command failed.
- **Deleting.** `delete` treats a workspace with a rebuild thread, or, in `rcman-admin`, with a
  phase in its row, as one being made: it marks it `deleting`, `_stop_working` ends what runs
  (the watcher does it for `rcman-admin`'s), and the rebuild's end (`_rebuild_ended`) removes
  it; `delete_person` waits for such workspaces as for those being made. `_rebuild_ended` looks
  a second time after its slow steps (`_stopped`, the collection), having first taken its
  thread out of `_making` under the workspace's lock, so that a deletion meanwhile is finished
  by it or, after it, by the deletion itself; `_make`'s final look has the same shape. A rebuild
  that ends in `Closing` keeps its phase, its `rebuild_state` and the images, and the next
  start settles it as a restart. A row `rcman-admin` left `deleting` with a phase
  that no thread of the service works on (`promoting` left over, a switch not put back) is
  removed by `settle_left_over`. A deletion after the commit leaves the server unstarted: `start_server` refuses a workspace no longer ready.
- **Restarts** (`_restore_rebuild`, `_restore_failed_rebuild`, before a restore looks at the
  container): `preparing` is cleared, with `REBUILD_MESSAGES["restarted"]`, and the next image
  removed; `switching` discards any container there, whatever image it is of - one of the old
  image may be the new one, with another user, environment or commands -, so that the restore
  makes it again from the old plan and runs its create commands again
  (`_create_commands_again`), and keeps the phase until that is done (`_put_back`:
  `restarted_switching`, or `put_back_later` after `rollback_failed`, `_put_back_error`). A
  container that cannot be made now leaves it in `switching`, for `settle_left_over`; one whose
  image is gone fails the workspace (`_image_gone`) and ends the phase (`_not_put_back`), the
  failure's words kept. `promoting` finishes the promotion. A
  failed workspace's phase is cleared with `restarted` in its `error`, its `failure` kept, its
  container discarded if it was switching.
- **The journal.** Each rebuild ends in one line on `rcman.workspaces`, `workspace <id>: ` and
  the outcome `_rebuild`, `_replace`, `_roll_back` and `_recover` return: what it ended in, and
  the first line of the reason where there is one.

## Stopping and starting a workspace

`Workspaces.stop` and `Workspaces.start` (`POST /api/workspaces/{id}/stop` and `/start`, see
[backend.md](backend.md#workspaces-and-servers); what colleagues are told is in
[the workspaces guide](../docs/workspaces.md)) stop a workspace's container to free what it uses,
and bring it back as a restore would. A stopped workspace is the state `halted` (`HALTED`; the
page says Stopped): its container is stopped on purpose, and its volume, its image and its row
are kept.

- **Admission.** `_power_refusal` is the one test, which the listing's `stoppable` and
  `startable` use too, from the row and this process alone: refused while an upgrade of rcman is
  under way (`rcman_upgrading`), before the restore is done (`rcman_starting`), for a Start while
  the instructions for Claude are missing from the tools, for a workspace that is not `ready`,
  `halted` or `paused` (`workspace_not_ready`), while a Stop of it is under way or it is being started
  (`workspace_stopping`, `workspace_starting`, looked at before what follows, as a Start's own
  thread, or a Rebuild's bringing a stopped workspace back, works on the workspace), while it
  is rebuilt or anything else works on it (`workspace_rebuilding`), and for a Stop of a stopped
  one or a Start of a ready one. It is asked before any lock, and again under `_images_lock`
  and then the workspace's lock, so that an upgrade's admission, which holds the images' lock,
  and a Stop or a Start each see the other: `rcman_upgrade._reason` gives
  `stopping_or_starting` while `any_powering()` finds one under way. A restore's or a
  Rebuild's mark (`_mark_starting`, under the workspace's lock alone) makes `any_powering()`
  true too, but carries no such guarantee.
- **Stop.** The admission puts the workspace in `_stopping` (under `_lock`) until the Stop is
  done, which `ready()` refuses (`workspace_stopping`: the servers' verbs, git, the terminal),
  the listing reads no server for, a forwarded port refuses (`Forwarding._open`) and the
  terminal's revocation look ends with `workspace_stopped`. Then, under the workspace's lock, the
  server, if tmux says it runs, is stopped with `Server.stop` (Ctrl+C, then `STOP_TIMEOUT`),
  killed if it still runs, never through `stop_server`, so `wanted` stays as the record that it
  ran. Without the lock, each step logged on failure and none stopping the rest:
  `on_stopping` (terminals.py ends the terminal, forward.py the forward sessions, transfers.py
  the transfers, each with `workspace_stopped`), `sweep_forwards`, the channel
  closed, and, where the container is there and runs, its Docker daemons ended, each stopping
  its containers (`_stop_daemons`, a try of its own, so that its failure never keeps
  `Runtime.stop` from running; see [Containers in a workspace](#containers-in-a-workspace)),
  and `Runtime.stop`, which ends what runs in it, the containers Podman runs in it among it,
  after the runtime's grace, and loses its tmpfs. Under the lock again, the row is written `halted`,
  `claude_version` and `error` cleared, only once the runtime says the container is not there or
  does not run (`_known_down`); one that still runs, or whose state cannot be told, leaves the
  row `ready`, its version kept, and the Stop is `workspace_stop_failed`. `_stopped(person)`
  runs once every lock is let go, since it takes the person's lock.
- **Start.** The admission writes the row `ready` and registers a thread in `_bringing_up`
  (under `_changed`), from when the workspace is being started: `ready()` refuses
  `workspace_starting`, and so does `start_server`, which asks again under the workspace's lock
  beside `_still_ready`, unless it runs in the thread that holds the mark; the listing says
  `starting` and reads no server, and `close` waits for it. A restore, and a stopped
  workspace's Rebuild, mark it too (`_mark_starting`, under the workspace's lock where the
  container is started), from then until its `postStartCommand` has run, so that a server's
  start cannot write `.claude.json` over what the command configures; not for a container kept
  running, nor for a switch being put back. A thread that does not start puts the row back.
  The thread (`_bring_up`) does what a restore does for the workspace (`_restore_workspace`):
  the container started where it stopped, or made again where it is lost from the image it was
  made from on its volume (`_remake`, the pinned image by its id, pulled again by its digest
  where the storage lost it), its `postStartCommand` run. Then, under the lock, a row still
  `ready` with no rebuild whose container is not there or does not run is stopped again, with
  `POWER_MESSAGES["not_started"]` and the cause in its `error` (`_still_down`): an exception's,
  or what a pull that may pass said (the `report` `_restore_workspace` hands `_remake`); one
  failed meanwhile, its image gone (`_image_gone`), deleted or whose state cannot be told is
  left. Then the server is started, pinned to the approved version, where `wanted` is set, the
  container runs and rcman is not closing (`_restore_server`).
- **Rebuild.** A stopped workspace may be rebuilt, its volume there
  (`rebuild_refusal`): its thread (`_rebuild_halted`) writes it `ready`, brings its container
  back as a Start does but without its server (`_container_back`), being started meanwhile
  until its `postStartCommand` has run (the listing says `starting`, `ready()` and
  `start_server` refuse `workspace_starting`, and `_power_refusal` and `rebuild_refusal` give it
  before `workspace_rebuilding`), and then rebuilds it as a ready one (`_replace`); whatever
  came of that but a cancel, rebuilt, put back as it was or refused, its server is started on
  the approved version if `wanted` is set, the row is ready, its rebuild ended or left only at
  `promoting` (a name move that failed, as `_replace` has it for a ready one), and its
  container runs, as a Start does (`_start_again`). A container that does not come up fails
  the rebuild, and the workspace is stopped again with why, in its `error` and its rebuild's.
- **Restore** follows the container's real state: a `halted` row whose container runs - one started
  outside rcman, or one that came up after its Start was found not to have - is written `ready`
  and brought back as a ready one with a container that kept running, its server started if
  `wanted`; nothing is stopped, since that would end what runs in it. One whose container is
  stopped or lost stays `halted` (`_restore_halted`). Nothing else starts a stopped workspace's
  container: `_reading_container` starts only a failed one's, and the canary runs a container of
  its own.
- **Deleting** a stopped workspace is deleting any other. A person's deletion waits for a Stop or
  a Start of their workspaces under way (`_wait_while_made`), which ends having found the
  workspace gone.
- **Limits.** Stopping and starting change no limit: the slices stay as they are set.
- **A paused workspace** may be stopped: the Stop resumes its container first, under the
  workspace's lock (`_unpaused`), since neither the server's Stop, an exec, nor `Runtime.stop`
  reaches a paused container (Podman refuses to stop one), and writes the row `ready`, then goes
  on as for any other. One that cannot be resumed is stopped no further: the row stays `paused`,
  and the Stop is `workspace_resume_failed`. `_known_down` takes a paused container for one that
  is not down, so a frozen workspace is never written stopped.

## Pausing and resuming a workspace

`Workspaces.pause` and `Workspaces.resume` (`POST /api/workspaces/{id}/pause` and `/resume`, see
[backend.md](backend.md#workspaces-and-servers)) freeze every process in a workspace's container
where it is, and let it go on. A paused workspace is the state `paused` (`PAUSED`; the page says
Paused): its server is neither stopped nor read, and keeps `wanted`, its sessions and its
`claude_version`, which stays pinned (`pinned_servers` counts a paused row with a version, so no
prune removes it); what it holds in memory stays held, and it uses no CPU. Only a runtime that
can pause one offers it (`Runtime.pausable`): Podman's, by `podman pause` and `podman unpause`,
whose own word `{{.State.Paused}}` is `Runtime.paused`, since Podman says a paused container is
not running; not the host runtime, whose Pause is `workspace_not_pausable`.

- **Admission.** `_power_refusal(PAUSE)`, as for a Stop (see
  [Stopping and starting a workspace](#stopping-and-starting-a-workspace)), refuses besides a
  runtime that cannot pause, a workspace being paused (`workspace_pausing`), a stopped one
  (`workspace_stopped`) and a paused one (`workspace_paused`); it is asked before any lock, and
  again under `_images_lock` and then the workspace's lock, so that an upgrade's admission and a
  Pause each see the other.
- **Pause.** The admission puts the workspace in `_pausing` (under `_lock`) until the Pause is
  done: `ready()` and `_still_ready` refuse `workspace_pausing`, the listing reads no server for
  it and says `pausing`, a forwarded port refuses (`Forwarding._open`), `devcontainer_changed`
  reads nothing, and the terminal's revocation look ends with `workspace_paused`
  (`paused_or_pausing`). Without the lock, each step logged on failure: `on_pausing`
  (terminals.py ends the terminal, as a Stop does, forward.py the forward sessions, transfers.py
  the transfers, each with `workspace_paused`), `sweep_forwards`, and the channel
  closed. Under the lock, the row is read again, and one deleted meanwhile is
  `workspace_not_found`, nothing paused; the channel is closed again, as a request let in before
  the admission may have opened one since, which would freeze with the container until its own
  timeout; and `Runtime.pause`. The row is written `paused` only once `Runtime.paused` says so;
  otherwise it stays `ready` and the Pause is `workspace_pause_failed`. The server is not stopped.
- **Resume.** `_power_refusal(RESUME)` lets through only a paused workspace
  (`workspace_not_paused`), not before the restore is done, nor while a Stop or a Pause of it is
  under way. It is not refused while rcman is upgraded, and may run during the upgrade, which
  `close` does not wait for: an unpause either happened or did not, and the restore after the
  restart follows the container's state (a paused row whose container runs is ready again, one
  still paused stays paused). Under `_images_lock` and the workspace's lock
  throughout: `Runtime.unpause`, and the row written `ready` once the container runs and is not
  paused, or left `paused` with `workspace_resume_failed`. The channel opens again when it is
  next needed, and the server, which never stopped, is read again.
- **While it is paused** a server's verbs, git, the files and the terminal are refused
  (`workspace_paused`), and so are a Start and a Pause of it (`workspace_paused`) and a Rebuild
  (`_rebuild_refusal_by_row`); a Stop and a Delete resume it first. The listing gives
  `server_error` `workspace_paused` and the row's `claude_version`, `stoppable` and `resumable`.
- **Deleting** resumes it first, as far as it can (`_remove`, `_unpaused`): a new exec in a paused
  container fails at once, and the terminal and transfers are ended through the channel; the
  removal by force works on a paused container all the same.
- **Sign-out.** A paused workspace's server, or one being paused, counts as running (`running`),
  unread, as a read begun during a Pause would freeze with the container. A sign-out
  that does not keep sessions resumes each of the person's paused workspaces with a server first
  (`resume_paused`, before the person's lock: a Resume takes the images' lock, which is never
  taken inside a person's), and then stops the running servers.
- **Restore** reads the container's real state (`_restore_paused`): a `paused` row whose
  container is still paused, as a restart or an upgrade of rcman leaves it, is left as it is,
  nothing reached in it; one whose container runs is `ready` again, brought back as one that
  kept running; one whose container is stopped or lost, as a restart of the machine leaves it
  (the container then reads exited), is written `halted`, its `claude_version` cleared, with an
  info line in the journal, and a Start brings it back. A `ready` row whose container is paused
  is written `paused`, the container's state looked at before whether it runs; a `halted` row
  whose container is paused has its Stop honoured: the container is resumed, its Docker daemons
  ended (`_stop_daemons`) and the container stopped, with a warning in the journal
  (`_restore_halted`).
- **Limits.** Pausing and resuming change no limit.

## The workspaces' condition

`Workspaces._changed`, a condition on a plain lock, not reentrant, is what every wait on the
service's own state waits on, and what each change of that state tells (`notify_all`, as the
waiters look for different things). It guards:

- `_build_places`, the places for builds (see [Building an image](#building-an-image)), given
  back by `_give_back_build`, which refuses one more than `MAX_BUILDS`;
- the `cancel` of work a deletion stops, which `_stop_working` sets under it;
- `_closing`, set by `close`;
- `_restore_running`, set by `start_background` and cleared as `restore` ends, after
  `on_restored`, and `_restores_running`, the restore's tasks under way, which refuses to go
  below none;
- `_unended`, the threads that make or rebuild a workspace (`_Made`) that have not ended, and
  `_ended_here`, the workspaces such a thread of this process ended for, until the workspace is
  removed;
- `_putting_back`, the put-backs of `settle_left_over` under way;
- `_bringing_up`, the threads starting a workspace: a Start's bringing it up, and a restore's
  or a Rebuild's bringing its container back (see
  [Stopping and starting a workspace](#stopping-and-starting-a-workspace)). `_stopping`, the
  workspaces a Stop is under way for, and `_pausing`, those a Pause is (see
  [Pausing and resuming a workspace](#pausing-and-resuming-a-workspace)), are under `_lock`, and
  a Stop and a Pause tell `_changed` as they end, for a person's deletion that waits for them.

A thread that makes or rebuilds a workspace has two marks: it counts as making it while its
`_Made` is in `_making` (under `_lock`), which `_being_made`, `delete`, the collection and
`_worked_on` read, and it has ended once it is out of `_unended`. It runs in `_run_made`, whose
end takes it out of both, however it ended; `_make` and `_rebuild_ended` take it out of
`_making` before their final look, under the workspace's lock. A thread that does not start has
both marks taken away again, and `create` removes the row it recorded, `rebuild` its phase. The
restore's own `_make` has no mark.

**The lock order** is a workspace's lock, a person's lock or the images' lock, then `_changed`,
then `_lock`. Nothing is waited for while `_lock` is held, beyond a channel's own lock tried
without blocking (`close_idle`); a body under `_changed` reads or changes
the state above, may take `_lock`, and reads no row, reports nothing and takes no other lock.
No thread waits on `_changed` while it holds a lock. `tests/test_changed.py` holds the order,
and that a workspace made ready leaves no mark.

**`close`**, rcman's shutdown, sets `_closing` and waits on `_changed`, `CLOSE_WITHIN_SECONDS` in
all, for the restore and its tasks, the making and rebuilding threads, the put-backs, the
threads starting a workspace, a restore's or a Rebuild's bringing its container back among
them, and the Stops and Pauses under way (`_stopping` and `_pausing`, read under `_lock`); then
it closes every channel. What has not ended by then is said in the journal, the workspaces still
marked in `_bringing_up` under "being started", those in `_stopping` under "being stopped" and
those in `_pausing` under "being paused", and left to the next start. Restore stops between steps,
but a step under way is not cut short: a repository's lifecycle command, a pull or a server's
start goes on, so one that hangs makes a shutdown wait the whole deadline. A workspace deleted
while its build waited for a place is removed during the shutdown, and finished by the next
restore if close gives up first. No put-back starts once rcman is closing.

## What rcman keeps, and brings back

The `workspaces` table (`backend/rcman/db.py`) holds each workspace's state —
`creating`, `ready`, `failed`, `deleting`, `halted` (stopped by its person, see
[Stopping and starting a workspace](#stopping-and-starting-a-workspace)) or `paused` (see
[Pausing and resuming a workspace](#pausing-and-resuming-a-workspace)) — and what should run: whether a
server is recorded in it (from its start until it is forgotten), whether it
should be running (`wanted`: set by a start or resume, cleared by a stop), and
the prefix it was started with.

- **Making.** `Workspaces.create` records the workspace as `creating` and makes
  it in a thread of its own; it becomes `ready`, or `failed` with what the
  runtime said, or with why the image's git does not do (none, or older than
  `GIT_MIN_VERSION` in `helpers/git_run.py`; see
  [backend.md](backend.md#git-in-workspaces)). Each step is a line of the row's
  `log`, which `ready` clears.
- **Cloning.** A workspace with a `source` is cloned after the git check, into
  its work folder, by `Repository.clone` (see
  [backend.md](backend.md#git-in-workspaces)). The clone runs under no lock, the
  person's and the workspace's alike, so that nothing waits for as long as it
  takes; `_working`, under the service's own lock, holds for each workspace whose
  clone, image pull, image build or lifecycle command is running the event a deletion sets. A
  failure fails the workspace with the cause, the exit code and git's
  words; the workspace and its folder stay until it is deleted. What follows the
  clone, a repository's devcontainer.json, is described under
  [A repository's devcontainer.json](#a-repositorys-devcontainerjson).
- **Deleting.** `delete` marks it `deleting`, ends its terminal (see
  [The terminal's shell](#the-terminals-shell)) and its transfers (see
  [Streams](#streams)), and removes its container and
  volume, which ends its server, then its row — never the person's sign-in; one still being made
  or rebuilt goes once that work stops (see [Rebuilding](#rebuilding), Deleting). One being cloned, pulled for, built for or running a lifecycle command is
  cancelled by deleting it: `_stop_working` sets its event, which stops a pull, and
  force-removes its builder, which ends a build, and its container, which ends git and the
  commands, and the
  making thread finds it `deleting` and finishes the removal; if the container
  cannot be removed now, the workspace goes when the work ends, at the latest at
  its timeout. Cancelling works across processes through the row: a deletion from
  `rcman-admin`, which has none of the service's events, only marks the row, and while the
  work goes on `_working_on` keeps a thread (`_watch`) that reads the row every
  `WORKING_POLL_SECONDS` and, once it is `deleting` or gone and no deletion in the service has
  stopped the work, calls `_stop_working` as such a deletion does, which also wakes a build that
  waits for a place; the work's end cuts its poll short, so the thread ends at once with the work. Deleting a person deletes each of theirs (see [people.md](people.md)).
- **Restoring.** When rcman starts, `restore` runs in the background, so rcman answers at once:
  it waits for the runtime, trying again while it is unavailable (where the instructions for
  Claude are missing from the tools, it leaves every row as it is and brings no workspace back,
  and the other steps still run, see [Workspace instructions](#workspace-instructions));
  finishes rows still `deleting`, and `creating` ones with no `source`, which are made again;
  fails a `creating` one with a `source`, which a restart interrupted while it was being made,
  with `CLONE_MESSAGES["restarted"]` (it is not cloned again, nor are its create commands run
  again, whatever it had done: the person deletes it and decides); settles a rebuild a restart
  cut short (see [Rebuilding](#rebuilding), Restarts); brings a `halted` workspace whose container
  runs back as a `ready` one, and leaves one whose container is stopped or lost as it is (see
  [Stopping and starting a workspace](#stopping-and-starting-a-workspace)); leaves a `paused`
  workspace whose container is still paused as it is, and writes one whose container stopped
  `halted` (see [Pausing and resuming a workspace](#pausing-and-resuming-a-workspace)); makes again a `ready`
  workspace whose container is gone, from its stored plan if it has one, and starts one that
  is stopped, and runs the plan's `postStartCommand` after either, the workspace being started
  meanwhile, as at a Start (see
  [Stopping and starting a workspace](#stopping-and-starting-a-workspace)); ends what earlier
  terminals left in one that kept running (see [The terminal's shell](#the-terminals-shell));
  removes what an interrupted read of an image left (`clean_probes`: probe containers, staging
  folders and the anonymous volumes nothing uses, `_clean_volumes`); applies the stored limits
  to the slices (see [Limits](#limits)), before any container is started; and once the
  workspaces are back, runs `Workspaces.restore_hooks`, each a step of its own, before what no
  row is for is removed: what a module that imports `workspaces.py` brings back at a start.
  `GitAccount.write_gh_for_everyone` is one (`main.py`): `config.yml` for every person let in,
  and `hosts.yml` for each with a token stored, under the person's lock, which makes the account
  volume of anyone who had none; `SharedSpace.ensure` is another, which has the shared space's
  container made and does not wait for it (see [The shared space](#the-shared-space)). The workspaces are brought back up to `RESTORE_WORKERS` at
  once, counted under `_changed` (see [The workspaces' condition](#the-workspaces-condition)),
  each in a thread of its own that goes on to start that workspace's server if it should
  be running (pinned to the approved version, as above), so that a workspace that is slow, a
  start command that hangs among the causes, does not keep another from being brought back; it
  holds one of the places until it is done, and the removal of what no row is for, the finishing
  of deletions and the settling of sign-outs wait for the last. A lost container is made again
  from the image **id** its plan holds (`Workspaces._pinned_image_is_there`), or, for a
  workspace with no plan (no devcontainer.json), from `workspaces.image_id`, recorded when it
  was first made (`_pinned`); a newer default image is for new workspaces. An id the storage no
  longer has is pulled again by the plan's digest (`runtime.repository_of` and the digest) and
  must then be the very image; with no digest the workspace is failed, saying to rebuild or
  delete it (`image_gone`, `default_image_gone`, and for an image rcman built
  `built_image_gone`, each recorded as its `failure`). A plan with no id (one stored without)
  pulls its image's name as it always did (`Runtime.pull`, which uses the image the runtime has
  when the registry cannot be reached). If the registry says the image is not there or may not
  be had (`workspaces.image_is_gone` reads its words), the workspace is failed likewise; any
  other failure of the pull - the network, a timeout, a registry that is down - leaves it ready
  without its container, logged, and the next restore tries again. What can be slow is done
  without the workspace's lock and under `_working_on`, so a deletion stops it. Restore stops
  between steps once rcman is closing; discards (the volume stays) every labelled container no
  row is for, and removes nothing at all
  - no container, build, image or Claude Code version - when the table has no workspace but the
  runtime has some, which is logged as an error (`_table_is_empty_of_workspaces_there_are`);
  collects the images nothing refers to (`_collect_images`: not while a workspace is being made
  or rebuilt, but by a rebuild's own thread as it ends, nor when a plan cannot be read, never
  one a container is made from, never by force, and the keep list is every stored plan's image
  and id, the `image_id` of each workspace with no stored plan (beside a plan it is stale and read
  nowhere, the plan holding its own image's id), the image built for each workspace under both its names
  (`BUILT_TAG`, `NEXT_TAG`), and the runtime's own: the configured default image and every image
  of its repository made after it, and every tag of the builder repository, since an upgrade builds
  the next ones beside the service, and the whole default repository where the configured image is
  not there, since nothing then tells the old from the new; an image with no name stays until it
  is `IMAGE_GRACE_SECONDS` old, being perhaps a layer of a build under way; names are compared
  fully qualified, as Podman lists them, `qualified_name`), which it does after a deletion too.
  `PodmanRuntime.collect_images` lists with `podman images -a`, so that the nameless images a
  build keeps for its steps are seen, each linked by `ParentId` to the image it is built on (one
  with none is a root). An image is kept by the keep list, the runtime's own, the grace, or a
  container made from it (`Containers`), and an image anything listed is built on is never tried,
  which keeps everything a kept image is built on: it goes at a later collection, once nothing is
  built on it. Podman's refusal is not counted on, since removing an image that has a child
  succeeds there (it removes the image's record, and the child is a root after it). An image
  that is not known by its turn was removed by something else meanwhile, counts as gone, and is
  not logged as staying. In practice
  `-a` changes little: the step images under kept images stay, and removing them would free no
  space, since the kept images use their layers; and removing a leaf takes its nameless parents
  that nothing else is built on with it. What frees an old default image is that a workspace's
  `image_id` keeps it only while the workspace has no stored plan. After the removals, at
  every collection, it runs Podman's own check of its storage,
  `podman system check --quick --repair --max=<LOOSE_LAYER_AGE>` (`_check_storage`), which
  removes the layers nothing refers to that are older than `LOOSE_LAYER_AGE`: what a pull, a
  load or a build that was stopped leaves, which no listing of images shows. It is never forced,
  so a layer in use is never touched; a younger one, which may be one a build, a pull or a load
  under way has made, the installer's builds, a sign-in container's or a canary's among them,
  is protected by its age alone. Each line it prints is logged on `rcman.runtime` at info, a
  failure or a run that does not end in `PODMAN_TIMEOUT` as a warning, and the collection goes
  on; nothing of it is audited. A client stopped at `PODMAN_TIMEOUT` does not stop the check the
  Podman service runs for it. It
  holds `_images_lock`, which `create` holds while it records a workspace, so a workspace is either
  seen by a collection or recorded after it; `rcman-admin` does not collect; removes each person an
  earlier rcman was deleting, once none of their workspaces is left, their
  sign-in first; finishes each Claude sign-out that waits for servers that
  no longer run; and sweeps what a roll-out of a Claude Code version cut short left and prunes the store
  (`ClaudeVersions.sweep`, `prune`). A step that fails is logged
  on `rcman.workspaces`, and the others go on.

Each person has a lock (`person_lock`) that a start holds from its account
check until its server runs, and signing in and out holds (see
[backend.md](backend.md#claude-accounts)); it is always taken before a
workspace's. Each workspace has a lock of its own, so its server's verbs, its deletion and
restoring it take turns. Restore leaves a workspace a request is making to that
request, brings back each other one as its row is then (the quick steps under its lock,
the slow ones without it, see above), and looks again, under the lock, just before removing a container no row is for, so
a workspace made while it runs is never taken for one left over. Removing the
last workspace of a person being deleted finishes their deletion; one whose
container could not be removed stays `deleting`, for the next start.
