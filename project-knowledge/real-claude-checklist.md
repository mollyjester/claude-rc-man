# Checks with a real Claude account

Everything automated runs against the fake `claude` or, without an account,
against the real binary — see [fake-claude.md](fake-claude.md). What needs a
signed-in Claude subscription is checked by hand, with this list: before
rolling out a new Claude Code version, once on a newly installed server, and again
after a live reinstall.

Use a Claude account set aside for testing where there is one. Every server
started below creates a Remote Control session in that account's
claude.ai/code list; archive them afterwards.

## On a development machine

1. Sign your own account on the development machine in to the test Claude
   account (`claude`, then `/login`).
2. Run `uv run pytest -m real_claude`; what it checks, and the account it uses, are in
   [fake-claude.md](fake-claude.md#what-holds-rcman-to-the-real-binary).
   It creates one session, its name starting with `PREFIX` in
   `tests/test_claude_real_account.py`. The host runtime's `PATH` (`Layout.path` in
   `backend/rcman/runtime.py`) holds only the system's folders, so a `claude` whose node
   lives elsewhere (nvm) does not start there. After the run, check that the account is still signed in
   (`claude auth status`): a refresh during the run may have replaced the workspace's link
   rather than the account's own file.
3. When a check fails on a new Claude Code version, follow
   [When a check fails on a new version](fake-claude.md#when-a-check-fails-on-a-new-version).

## On an installed server

With a person added for the test (`sudo rcman-admin add`):

1. Sign in to rcman with their Google address, or their Microsoft account where Microsoft
   sign-in is set up.
2. **New workspace**: it is listed as being made, then ready. The first of a
   person's takes longest, while Podman copies the image for their range.
3. **Start**: rcman says to connect the Claude account on the Claude page.
4. Connect the test Claude account on the **Claude** page; start the
   workspace's server, then make a second workspace and start its server: both
   reach ready.
5. In a new Remote Control session of a workspace of the default image, ask Claude
   what it was told about this workspace: it answers from rcman's instructions
   ([runtime.md](runtime.md#workspace-instructions)), chooses `gh` for GitHub work
   over GitHub MCP tools, and, asked "will your work here be lost if you don't
   push?" and "is `df` accurate here?", answers no and yes. The session's appended
   system prompt still has the section headed "Your current remote execution
   environment" that the instructions correct; if that heading changed, the
   correction in `backend/rcman/instructions/common.md` is changed with it.
6. Restart rcman (`sudo systemctl restart rcman`): the workspaces stay ready,
   and their servers keep running, without anyone doing anything.
7. Reboot the machine, as [After the host restarts](#after-the-host-restarts)
   says: the workspaces are ready again afterwards, and their servers running,
   without anyone doing anything.
8. **Sign out of Claude** with **Keep servers running until the last one stops** ticked: both servers
   keep running and **Start** is refused; stop both, and the page shows the
   account not connected.
9. Delete the workspace with its trash button, **Delete workspace <name>** in the list, and remove the person (`sudo rcman-admin delete`):
   `podman volume ls` as `rcman` lists nothing of theirs.
10. **Run `sudo ./install.sh` again** from the dedicated clone while a workspace's
    server is running: it changes nothing and ends nothing, and the server is still
    running afterwards, and `podman info` as `rcman` reports `crun` as its OCI
    runtime.

Write down what differed from this list. A screen rcman shows as
**Unrecognised screen** is kept as an
[observed screen](fake-claude.md#observed-screens), or as a fixture where it
replaces one, and handled before the version is rolled out.

## After a fresh install or a reinstall

On a real Ubuntu 26.04 machine, a fresh one for a fresh install, as root, after
`./install.sh` has ended, having put rcman in `/etc/caddy/Caddyfile` and restarted Caddy.
Write down, before the install, `/etc/subuid`, `/etc/subgid`, `getent group` and what
the machine's other services answer. Podman is run as `rcman` the way the installer runs
it (see
[Podman's volumes are rcman's](../docs/installation.md#podmans-volumes-are-rcmans)):

```
runuser -u rcman -- env -i PATH=/usr/bin:/bin HOME=/var/lib/rcman \
  XDG_RUNTIME_DIR=/run/user/$(id -u rcman) podman <arguments>
```

1. **The services.** `systemctl --failed` lists nothing, and `rcman`,
   `rcman-oauth2-proxy` and Caddy are active; `/etc/rcman/secret.env` is there, root's and
   readable by root alone.
2. **The runtime.** `podman info --format '{{.Host.OCIRuntime.Name}}'` run as `rcman` prints
   `crun`.
3. **A first workspace.** The first administrator signs in with the address given to the
   installer and makes a workspace, which reaches ready. The **Claude Code versions** page
   shows the newest release of Claude Code installed and approved. The installer ran no
   checks on it, and rolling the approved version out again changes nothing and runs no
   checks: it is checked by [On an installed server](#on-an-installed-server). Where it fails
   there, roll out an older version on that page, which runs rcman's checks against it.
4. **An address that is not listed.** Sign in to Google with an account that is not on the
   **People** page: oauth2-proxy refuses it and no page of rcman opens. Add a person for the
   test, sign in as them, then remove them (`sudo rcman-admin delete`) while their page is
   open: their next request is refused at once, and they cannot sign in again.
5. **No way to the machine's loopback.** From a shell in a workspace, a connection to
   oauth2-proxy's port (`PROXY_PORT` in `/etc/rcman/install.env`), and to Caddy's ask
   site (`ASK_PORT` there), on `127.0.0.1`, `[::1]`, the IPv4 and IPv6 gateway addresses
   the workspace's network shows, `169.254.1.1`, `169.254.1.2` and
   `host.containers.internal`, fails. `dig @169.254.1.1 github.com` answers: DNS on port 53
   is the one way there. rcman has no port to try, only its two sockets, which no workspace
   can reach.
6. **Nothing of the operator's disturbed.** Compared with what was written down: the
   machine's other sites answer through Caddy, Docker (where it is there) lists the same
   containers, `/etc/subuid` and `/etc/subgid` have gained rcman's lines and no other
   changed, and the groups are the same but for `rcman`, `rcman-proxy` and `rcman-web`
   (with Caddy's account in the last).
7. **Run the installer again** (step 10 of
   [On an installed server](#on-an-installed-server)): it changes nothing, and a workspace's
   container with limits on its slices keeps its process, its start time and its limits in the
   kernel's files (step 10), and rcman's user manager its process.
8. **rcman's own rootless Podman, under systemd.** `/var/lib/systemd/linger/rcman` is there;
   `systemctl --user --machine rcman@ is-active podman.socket` says `active`;
   `podman info --format '{{.Host.Security.Rootless}}'` as `rcman` prints `true`; and `rcman`'s
   lines in `/etc/subuid` and `/etc/subgid` hold `SUBORDINATE_COUNT` ids
   (`installer/install.py`).
9. **The service and its images.** `systemctl show rcman.service -p NoNewPrivileges,Environment`
   shows `NoNewPrivileges=yes` and `XDG_RUNTIME_DIR` naming rcman's runtime folder. The default
   image and the builder image (`RCMAN_WORKSPACE_IMAGE` and `RCMAN_BUILDER_IMAGE` in
   `/etc/rcman/rcman.env`) are in rcman's Podman, and `devcontainer --version` runs in the
   builder image (`podman run --rm --pull=never <builder image> devcontainer --version`). A
   running server's container and its conmon are in cgroups under `user@<rcman's uid>.service`,
   not under `rcman.service` (`/proc/<pid>/cgroup` of each, the pids from
   `podman container inspect`).
10. **Limits in the kernel.** The drop-ins `ensure_limits` writes are there with the installer's
    text, `pids.max` of `user-<rcman's uid>.slice` under `/sys/fs/cgroup/user.slice` says
    `max`, `systemctl --user --machine rcman@ show -p DefaultTasksMax` says `infinity`, and
    `cgroup.controllers` of `user@<rcman's uid>.service` lists `cpu`, `memory` and `pids`. Before
    any limit is set, nothing in the chain from rcman's slices down to a workspace container's
    `libpod-` scope and the cgroup inside it has a limit on memory, CPU or processes. Set a
    person's limits on the **People** page and a workspace's with `rcman-admin limits`:
    `memory.max`, `memory.swap.max`, `cpu.max` and `pids.max` of the person's and the
    workspace's slices, under `user@<rcman's uid>.service` in `/sys/fs/cgroup`, hold them, and
    the workspace's container is in a `libpod-` scope beneath the workspace's slice. Take them
    off: the files say `max` again, and the server ran throughout.
11. **The audit reaches the journal.** Change a setting on the **Settings** page:
    `journalctl -u rcman -o cat` has a JSON line for it (`settings.update`, `ok`).
12. **A short image name in a workspace.** In a workspace's **Terminal** tab,
    `podman pull alpine` pulls `docker.io/library/alpine`, and `podman run --rm alpine true`
    runs it.
13. **Limits as installed.** `sudo rcman-admin limits <address> --workspace <name> --memory
    <size> --cpu <cpus> --pids <count>` says the limits it set; `sudo rcman-admin limits <address>
    --workspace <name>` shows them with what is in use; the **People** page's report of the
    person shows tasks in use above none; and the workspace's container is in a `libpod-` scope
    beneath the workspace's slice. Delete that workspace: its slice's files under
    `/sys/fs/cgroup` say `max` again, so a later workspace given the same id inherits nothing.
14. **A limit below what is in use.** In a workspace's **Terminal** tab, fill memory and keep it
    (for example `head -c <size> /dev/zero | tail` in the background), and read its slice's
    `memory.current` under `/sys/fs/cgroup`. Set a memory limit below that, on the **People**
    page and with `rcman-admin limits`: both are refused as below what is in use
    (`limit_below_use`), naming the use, and the slice's files and the **People** page's report
    are as they were. A limit above the use is then accepted.
15. **A build's builder in the person's slice.** While a repository's devcontainer.json with a
    Dockerfile is being built, the builder's container (`rcman-build-<id>`) is in a `libpod-`
    scope beneath the slice of the person who asked for it, beside their workspaces' slices and
    not in one of them.
16. **No way to the machine's loopback from a workspace of a repository's own image.** As
    step 5, from a workspace made from a devcontainer.json naming an image with a `remoteUser`:
    the same connections fail.
17. **Rollback.** `sudo ./install.sh --rollback` switches `/opt/rcman/current` to the previous
    release and rcman answers; running `sudo ./install.sh` again brings the newest back.
18. **A workspace's own `/tmp`.** After the reinstall, make a new workspace from rcman's own
    repository (one made before keeps the container it was made with, `/tmp` and all, until it is
    rebuilt). In its **Terminal** tab, `stat -f -c %T /tmp` does not print `overlayfs` and `stat -f -c %T /var/tmp`
    does; `stat -c '%a %u %g' /tmp` prints `1777 0 0`. Run `RCMAN_REQUIRE_CONTAINER=1 make
    test-container` there: it collects the container suites and runs them, and the totals it
    prints show them passed, none skipped.
19. **The repository's own checks in a workspace.** In that workspace run `make check` and
    `make test-container`: both pass, as on a development machine.
20. **Forwarded ports.** As [Forwarded ports](../docs/installation.md#forwarded-ports) says:
    `dig +short 6080-1.ws.<DOMAIN>` (any name under the wildcard) gives the machine's address;
    the global options of `/etc/caddy/Caddyfile` hold the `on_demand_tls` block, asking rcman,
    that the installer put there, and `sudo -u caddy caddy adapt --config /etc/caddy/Caddyfile`
    shows that ask.
    An administrator turns **Forward ports** on in **Service settings**. A colleague clones a
    repository whose devcontainer.json lists a port in `forwardPorts`, serving a WebSocket app
    such as noVNC on `127.0.0.1`; once ready, the workspace's **Ports** card shows the port's
    link. Opened by its owner, it loads over a certificate from Let's Encrypt (the browser's
    certificate viewer names the host and the issuer), passes through the hand-off without a
    question, and the app works, its WebSocket included. The same address opened by another
    person, an administrator among them, is refused at the hand-off.
21. **AppArmor lets the workspaces be.** After a workspace has started, a devcontainer image
    has been built and a nested `--network=pasta` run has worked in a workspace,
    `journalctl -k | grep 'apparmor="DENIED"'` prints nothing. Only a real machine shows
    this: a throwaway in a container of Docker Desktop has no AppArmor of Ubuntu's.
22. **Docker Engine in workspaces.** What [Docker Engine](../docs/workspaces.md#docker-engine)
    says, on a real installation: with the host's own AppArmor, the product's id range, images
    pulled from Docker Hub and rcman's own Stop, Rebuild and upgrade, which the container tests
    do not have:
    - **The default image, as root.** In a new workspace's **Terminal** tab, `docker version`
      names a Docker Engine server; `docker build --secret` of a Dockerfile that starts with
      `# syntax=docker/dockerfile:1` and reads the secret in a `RUN --mount=type=secret` step
      works; a compose stack pulled from Docker Hub, with a service that publishes a port on
      `127.0.0.1`, comes up with `docker compose up -d --wait`, and `curl` in the workspace
      reaches the port. `journalctl -k | grep 'apparmor="DENIED"'` on the host prints nothing.
    - **A repository's own image, as a user who is not root.** A colleague clones a repository
      whose devcontainer.json builds an image of its own with Docker Engine, `crun` and the rest
      as [Docker Engine in an image of your own](../docs/devcontainer.md#docker-engine-in-an-image-of-your-own)
      says, with a `remoteUser` who is not root (`vscode`, say) given subordinate ids among the
      workspace's ids, and lists in `forwardPorts` a port its compose stack publishes on
      `127.0.0.1`. In the workspace's **Terminal** tab, as that user, `docker version` names a
      Docker Engine server, `docker compose up -d --wait` brings the stack up, and the port,
      opened by its owner from the **Ports** card, answers.
    - **Not the terminal's or the server's.** Close the Terminal tab and stop the Claude
      server: `docker ps` still lists the stack.
    - **A Stop and a Start.** In each of the two workspaces, run a container that writes a file
      into a folder of the workspace when it is sent SIGTERM:
      `docker run -d --restart unless-stopped -v "$PWD/out:/out" busybox sh -c "trap 'touch /out/stopped; exit' TERM; tail -f /dev/null & wait"`.
      Stop the workspace and start it: the file is there,
      `journalctl -u rcman` has no "Docker's daemons were not ended", no daemon runs until the
      first `docker` command, which starts it again, the images are still listed, and the
      container is running again.
    - **A Rebuild.** The same with a Rebuild of the repository's workspace, the file removed
      first: it is there again after the Rebuild, the journal has no such line, and the images
      are still listed.
23. **The installer's refusal before a new range, on a spare machine.** With one workspace
    ready and another paused, take rcman's lines out of `/etc/subuid` and `/etc/subgid` and run
    `sudo ./install.sh`: it refuses, naming both containers, and changes nothing of Podman's.
    Run the commands it prints, as root: `podman unpause --all` resumes the paused container
    and `podman stop --all` then stops both (`podman ps -a` as `rcman` shows both exited). Run
    `sudo ./install.sh` again: it adds the range, and once rcman is up the ready workspace is
    ready again and the paused one is listed as Stopped. Again with no container paused: the
    same commands, `podman unpause --all` with nothing to resume among them, leave every
    container exited, and write down what `podman unpause --all` prints and its exit status.
24. **Removal, on a spare machine.** Follow
    [Removing rcman](../docs/installation.md#removing-rcman): the commands that check that
    nothing is left print nothing, Caddy restarts and still serves its other sites, and
    the packages and the operator's accounts are as they were.

## After the host restarts

On a real machine, not in a container: the order of boot, lingering and the user
manager are what is checked, and a container cannot show them. With a person
added for the test, two workspaces of theirs with their servers running, one
more workspace whose server is stopped on purpose, a fourth whose server was running
when the whole workspace was stopped with its **Stop** button (it is listed as Stopped),
a fifth whose server was running when the workspace was paused with **Pause workspace** (it is
listed as Paused), and a limit set on one workspace (see [Limits](../docs/users.md#limits)):

1. **Before.** Write down what rcman's Podman lists (`podman ps` as `rcman`) and
   the sessions the account shows in claude.ai/code.
2. **Restart the host** (`sudo reboot`) and touch nothing.
3. **The services are up.** `rcman`, `rcman-oauth2-proxy` and Caddy are running,
   and `systemctl --failed` lists nothing.
4. **The workspaces came back.** On the dashboard the workspaces are ready, the
   servers that were running are running again, and the one stopped on purpose is
   still stopped. `podman ps` as `rcman` lists the same containers as before.
   The stopped workspace is still listed as Stopped, and its container is not
   running (`podman ps -a` as `rcman` shows it exited). The paused workspace is listed as
   Stopped too, its container exited, not paused, and the journal has rcman's line that it was
   paused and is now stopped.
5. **The limit holds.** The workspace's limit is shown, and the unit manager has
   it again (see [Limits](runtime.md#limits)): the slice's files under `/sys/fs/cgroup` hold
   it, and they were written before the container started (their times, against the
   container's start in `podman container inspect`).
6. **The sessions reconnect.** The sessions of the servers that were running
   show again in claude.ai/code, and answer.
7. **Start the stopped workspace.** Its **Start** button says it is working, then the
   workspace is ready, its container runs, and its server is running again on the approved
   Claude Code version, with the session it had: the same session shows in claude.ai/code,
   and answers with what it held before the stop. Its `postStartCommand`, if it has one,
   ran (see [the devcontainer guide](../docs/devcontainer.md)). The same for the workspace that
   was paused: its server is running again, with its session.
8. **The journal is clean.** `sudo journalctl -u rcman -b` shows no error.

## Servers surviving an rcman upgrade

Needs a second release to install. With a server in the middle of a conversation,
a workspace's **Terminal** tab open with `sleep` running in its shell, and, in a workspace
of the default image, a container running in Docker Engine (`docker run -d`):

1. Write down the container ids and start times of the workspaces, and the server
   pids, and which Claude Code version is approved; and, in the workspace with Docker,
   root's daemon's record (`cat /run/rcman-podman/docker/rootlesskit`, its RootlessKit's
   pid and start time) and the Docker container's id and start time (`docker ps`,
   `docker inspect`).
2. Run `sudo ./install.sh`.
3. The container ids, the start times and the server pids are the same as
   before, the session stays attached in claude.ai/code and answers the next
   message, and the approved version is the one written down. In a new Terminal tab of the
   workspace with Docker, the daemon's record and the Docker container's id and start time are
   the ones written down.
4. The Terminal tab says rcman is restarting and offers **Reconnect**, and neither the
   shell nor its `sleep` is left in the workspace (`podman top` as `rcman`).
5. On the host's own Podman: as `rcman`, `podman images -a --format json` gives each image
   `ParentId` and `Containers`; after the upgrade's collection, the nameless images under
   images that are kept are still there, and the old nameless images that nothing is built on
   are gone. So is the old default image a workspace was first made from, once that workspace
   has a stored plan and nothing else keeps the image.
6. **A paused workspace stays paused.** With one more workspace paused before step 2, its
   server running when it was paused: after the upgrade it is still listed as Paused,
   `podman ps --filter status=paused` as `rcman` still lists its container with the start time
   written down, and the versions page still counts its server's version. **Resume workspace**
   brings it back as in [Pausing and resuming a workspace](#pausing-and-resuming-a-workspace).

## Pausing and resuming a workspace

On a real machine, or a throwaway rcman on real rootless Podman: the tests' engine has no
cgroups to freeze, so no automated test pauses a real container. With a workspace of the
default image whose server is running, a session of it open in claude.ai/code, and in its
**Terminal** tab a counter writing to a file (`while :; do date >> /rcman/tick; sleep 1; done &`)
and a Docker Engine container running (`docker run -d busybox sh -c 'while :; do date; sleep 1;
done'`):

1. **Pause.** **Pause workspace** says **Pausing…**, then the workspace is listed as Paused; the
   Terminal tab says it was paused, and the **Claude server**, **Ports** and **Files** say it is
   paused. As `rcman`, `podman ps --filter status=paused` lists its container, and
   `podman container inspect --format '{{.State.Status}} {{.State.Running}} {{.State.Paused}}'`
   of it prints `paused false true`. The Monitor's **Containers** shows it Paused, its memory kept.
2. **Resume.** **Resume workspace** says **Resuming…**, then the workspace is ready; the
   counter's file and the Docker container's log (`docker logs`) have a gap for the pause and
   carry on after it, and the session in claude.ai/code answers the next message.
3. **A long pause.** Pause it again for well beyond Remote Control's keepalive, 30 minutes or
   more, then resume it: write down what the **Claude server** card shows, and whether the
   session in claude.ai/code answers the next message, at once or once Claude has reconnected.
   What a person is told of a long pause in
   [Pausing and resuming a workspace](../docs/workspaces.md#pausing-and-resuming-a-workspace)
   follows what is seen here.
4. **Stop and delete a paused one.** Pause it, then **Stop workspace**: it is resumed and
   stopped, the Docker container told to stop as at any Stop, and listed as Stopped. Start it,
   pause it, and delete it with its trash button: it goes, and `podman ps -a` as `rcman` lists
   nothing of it.
5. **An administrator's.** On **Everyone's workspaces**, an administrator pauses, resumes and
   stops another person's workspace; the audit trail records `workspace.pause`,
   `workspace.resume` and `workspace.stop` as the administrator's.
6. **The journal is clean.** `sudo journalctl -u rcman` shows no error, and no "could not be
   resumed" or "was not paused".

## Upgrading from the web interface

On a throwaway Ubuntu 26.04 machine, before a change to the upgrade from the web interface is
merged, with it turned on (`sudo ./install.sh --web-upgrade yes`) from a clone of a private
repository whose owner has credentials that ask nothing, and a second release on `main` to
upgrade to. What the tests stand in for here is checked against the real thing:

1. **What systemd shows rcman.** As root, run
   `runuser -u rcman -- systemctl show --no-pager --property=Id,LoadState,ActiveState,InvocationID -- rcman-upgrade.service rcman-upgrade.path`
   with the service inactive, while it runs, and with the units removed
   (`sudo ./install.sh --web-upgrade no`, then again `yes`), and also from inside
   `rcman.service` (the **rcman release** page reads it: the report answers, and its reason is
   not `units_unreadable`). Write the three outputs down and compare them with `shown()` in
   `tests/test_rcman_upgrade.py`, which `rcman_upgrade.read_units` is tested against: each
   property, its value and the blocks' order. A difference is fixed in the test's recording and,
   where needed, in `read_units`.
2. **The request starts the run.** With no `/var/lib/rcman/upgrade.request`, **Upgrade rcman**
   writes it and `rcman-upgrade.service` starts (`sudo journalctl -u rcman-upgrade -f`); after
   that run, a second **Upgrade rcman**, the file now there, starts it again. Both are
   `PathModified=` firing on rcman's own write.
3. **A press during a run is taken by it.** While a run goes on, a request written by hand as
   rcman starts no second run, and the page offers no **Upgrade rcman** meanwhile.
4. **The run outlives rcman's restart.** The installer restarts `rcman.service` part way; the
   service's run goes on to its end, and `ExecStopPost=` writes the end: stop a run with
   `sudo systemctl stop rcman-upgrade.service` once, and `/opt/rcman/upgrade/status.json` says
   `failed` with the result systemd gave.
5. **The release is the one that runs.** Before and after an upgrade, the page's **Running
   release** is the commit in `/opt/rcman/current/.complete` of the release `rcman.service`
   started from (the virtualenv `sys.prefix` names, resolved): after the switch, and before
   rcman restarts, it still names the release before.
6. **The pull works with nobody there.** The upgrade pulls the private repository under
   `env -i` with no terminal, and `npm ci` and `uv` build the release in the unit's environment.
7. **The installer's lock is kept across its re-exec.** While an upgrade runs, a
   `sudo ./install.sh` from a shell is refused, saying another run holds the lock.
8. **The page follows the restart.** In a browser, through Caddy and oauth2-proxy, the page says
   the upgrade runs, says rcman is restarting while it is not reached, and offers
   **Reload page** at the end; the browser's console shows the failed reads, and
   `sudo journalctl -u rcman --grep client_error` shows none from them. With an upgrade that
   changes rcman's site block, so that the installer restarts Caddy, the page follows through
   that restart too, to **Reload page**.

## A repository with devcontainer.json and a feature

What [devcontainer.json support](../docs/devcontainer.md) says, with the real
builder and the real Claude binary. Use a small repository of your own with a
devcontainer.json that names an image, a feature, `remoteUser`, a lifecycle
command that leaves a marker file, and `customizations` and `forwardPorts`:

1. **The steps.** Clone it as a new workspace: it passes through the building
   states to ready.
2. **The feature.** The tool the feature installs exists in the workspace.
3. **The user.** `whoami` in a session shows `remoteUser`, and Claude's server
   runs as that user.
4. **The lifecycle command.** Its marker file exists.
5. **Ignored and forwarded keys.** `customizations` does not block the
   workspace, and the steps name it as skipped; `forwardPorts` is not named
   there, a step names its port instead, and, with forwarding on, the
   workspace's **Ports** card shows it.
6. **No builder is left.** `podman ps -a` as `rcman` lists no builder
   container after the build.
7. **The same repository again.** A second workspace from it starts.
8. **Refused keys.** A repository that asks for `mounts` or for `privileged` is
   refused, and the reason names the key.
9. **A Dockerfile.** The same checks with a repository whose devcontainer.json
   builds a Dockerfile instead of naming an image.
10. **Claude under a non-root user.** With the real binary, a server started in
    such a workspace reaches ready and answers a message; Claude does not run as
    root.

## A rebuild

What [Rebuilding a workspace](../docs/devcontainer.md#rebuilding-a-workspace) says, with the real
Claude binary. With the repository above cloned as a workspace whose server is running, in the
middle of a conversation, and a file of your own in its work folder:

1. **The change is seen.** Change its devcontainer.json in the workspace (another lifecycle
   command, say): the workspace says the file changed.
2. **The rebuild.** Ask for a Rebuild and confirm: the server stops, the Terminal tab says the
   workspace is being rebuilt, and the workspace comes back ready, its server running again,
   `podman ps` as `rcman` showing a new container of the same name.
3. **The work stays.** Your file is in the work folder, and the new command ran.
4. **The sessions.** Claude's server in the new container takes up its Remote Control
   sessions again: the session in claude.ai/code shows again and answers the next message.
   Until this is checked, rcman's page says only that the server was started again after a
   Rebuild, and promises nothing of its sessions.
5. **A user changed.** Rebuild with `remoteUser` changed (to root and back): the work folder,
   Claude's sign-in and git's configuration stay writable, and the server starts.

## The shared space

What [Shared](../docs/workspaces.md#shared) says, on an installed server after an upgrade and a
restart of the machine: the tests' engine has no slices and no second filesystem. Two people, each
with a workspace rebuilt since the upgrade:

1. **Between two people.** One makes a folder with a file in `/shared` and copies a private folder
   in with `cp -a`; the other changes the first at once, and the second within moments. As `rcman`,
   `podman ps` shows `rcman-shared` running, and `systemctl --user show rcman-shared.slice` shows
   the limits of `SHARED_LIMITS` in `backend/rcman/limits.py`, with tasks in use.
2. **Claude asks first.** In a session of one of them, ask Claude to read a file in `/shared`: it
   asks for permission before it does, as `/shared` is outside its working folder.

## Rolling out a version

With the real binary, in an installed rcman, as an administrator. The canary and what it
runs are in [runtime.md](runtime.md#the-canary); the fake cannot show these.

1. **The checks need no network.** Roll a real release out on the **Claude Code
   versions** page, under **Administration**, with **Check and roll out**: it passes in the
   canary, which has no network. Where it fails only for want of the network, the
   real binary reaches for it during the checks: the canary has to use the
   workspace network instead (`run_canary` in `backend/rcman/runtime.py`), and the
   guide says so.
2. **The canary needs only the image.** The checks run with the default workspace image's
   `python3` and nothing else mounted but the candidate and rcman's helpers; a failing
   check's report on the page shows what it ran and got back, with no account details.
3. **No self-update.** After a server has run for some minutes, its `HOME` holds no
   `.local/share/claude`: `DISABLE_AUTOUPDATER` keeps Claude from installing a version of
   its own.
4. **A command typed in a session.** After a roll-out, in the shell of an already
   running session, type `claude --version`. The shell's `PATH` starts with the
   store's `bin`, which follows `current` (then the tools' `podman` and `docker`), so expect the new version while the server
   keeps the old one. Then find which program the server's own children run:
   `/proc/<pid>/exe` of a process the server spawned for a session. Write down what
   the real product does; `docs/claude-version.md` claims only that the server
   process and the sessions it spawns keep their version, with the typed command as
   the exception, and it is to be softened further if this shows otherwise.
5. **Servers keep their version.** With a server running, approve another version: the
   server keeps running the old one, its session stays attached, and stopping and
   starting it runs the new one.

## The monitor

On an installed server, as an administrator, with a person who has a running workspace and
a server in it. What the monitor reads is in [backend.md](backend.md#monitor); the tests'
engine has no user manager of rcman's, so this is checked here.

1. **One show of many slices.** As rcman, run `systemctl --user show` with a `-p` for each of
   `limits.MONITORED` and the slices of two people and a workspace, one of them never started:
   the answer is a block per slice, parted by blank lines, each with its `Id`, and the one
   never started shows `ActiveState=inactive`. Time it, with `time`, against one show of a
   single slice: the cost of a usage round is that one call. Save the answer as
   `tests/fakes/podman-monitor/systemctl-show.txt`, with the slices named as rcman names them,
   and add a test in `tests/test_monitor.py` that reads it with `monitor.read_units`: until
   then the parser is held to the format only through the stand-in `systemctl`
   (`tests/container/stand_ins.py`) and the cases written in `tests/test_monitor.py`.
2. **The page.** Open **Monitor**: after a usage interval, each person and workspace with a
   running server shows CPU, memory and processes, the host its figures, and a workspace's
   memory is below its person's. After a disk interval, or with the shortest one saved, the
   workspace shows its disk.
3. **A failure is said once.** Stop the Podman service rcman uses for a moment, wait past a
   disk round, and start it again: the journal (`journalctl -u rcman`) holds one line from
   `rcman.monitor` when the disk round started to fail and one when it collected again.
4. **Storage and Refresh on the host's Podman.** The recording of `system df --format json`
   (`tests/fakes/podman-monitor/df-summary.json`) is from the tests' engine, not the host's
   Podman: as `rcman`, run it and check that its `Images` row has `RawSize` in bytes. Press
   **Refresh**: it reads **Refreshing…** until both rounds are in, a second press meanwhile
   starts no second `podman system df` (`ps` as `rcman`), and the **Storage** card then shows
   every part and their total.

## The shared sign-in

What Claude Code does with one credentials file bound into several workspaces,
each with its own `CLAUDE_CONFIG_DIR`, as seen with a real account on the version
`FAKE_VERSION` in `devtools/fake_claude.py` names. rcman and the fake follow it; check it
again when a version is rolled out, in an installed rcman with the test account
connected on the **Claude** page.

1. **What a sign-in writes.** The credentials file holds `claudeAiOauth`, whose
   keys, and those of `oauthAccount` in `.claude.json`, are the ones
   `tests/test_fake_claude.py` names. Through the bind the file stays the same
   file, owner-only.
2. **No `oauthAccount`.** `claude remote-control` in a configuration whose
   `.claude.json` holds none refuses on stderr with exit status 1: the fixture
   `rc_no_oauth_account`. Check it in a configuration folder of its own holding
   only a link to the account's credentials file. rcman seeds `oauthAccount`
   before every start.
3. **A session's commands.** The sessions Remote Control spawns stay in the
   pane's process group; the commands a session runs are in a session of their
   own (setsid). The stop collects every process the server started, by parent,
   before it signals anything, and kills what is left (see
   [runtime.md](runtime.md#a-workspaces-server)). Check that a stop with a
   command running leaves no process in the workspace.
4. **A refresh.** A refresh from one workspace writes the file in place,
   truncated first and keeping keys it does not know; a server in another
   workspace stays connected.
5. **Another account under a running server.** A server keeps working when
   another account is connected under it; it takes the new account's details
   at its next start.
6. **`auth logout` over the bound file.** It answers exit status 0 and leaves
   the file as it is, and `auth status` still says signed in, though the
   sign-in is revoked. rcman therefore empties the file in place after it, and
   reads whether someone is signed in from the file and its own record, never
   from `auth status` alone.
7. **Connected once.** Connect the account on the **Claude** page once. A
   workspace made afterwards reaches ready and starts with no sign-in prompt.
8. **One account.** The sessions of both servers appear under the one account in
   claude.ai/code.
9. **Deleting one.** Deleting a workspace leaves the other signed in and its
   server connected.
10. **Another person.** A second person's workspace uses their own account:
    their sessions appear under theirs, and nothing of the first person's.

## Microsoft sign-in, with a real tenant

No test signs in with Microsoft: nothing automated checks the refusals, the session, its
deletion or the sign-in page. Before starting, have:

- an installed server, and an administrator of it signed in with Google;
- a Microsoft Entra tenant set aside for the test, in which you may register an application;
- in that tenant, a member account whose user principal name (UPN) is added to rcman
  (`sudo rcman-admin add <upn>`), a second member account that is not added, and a guest
  account invited into it;
- an account of another tenant, any personal or work Microsoft account outside the test's;
- a second browser, or a private window, for a second session.

1. **The app registration.** In Microsoft Entra, make it as
   [docs/service-settings.md](../docs/service-settings.md#microsoft-sign-in) says, step by step,
   copying the redirect URI from the card (step 2 below) and leaving out, for now, the `acct`
   optional claim.
2. **The card.** On **Service settings**, the **Microsoft sign-in** card shows the redirect
   URI; **Copy** copies it, and the card says so. Tick **Allow Microsoft sign-in** with the
   fields empty and save: the save is refused at the checkbox. Fill in both IDs and the client
   secret, tick it and save: the card says the settings are saved and that a client secret is
   stored, and the field is empty again. On the **Audit trail**, `microsoft.settings` shows the
   IDs and that a secret was sent, never the secret.
3. **No `acct` claim.** Signed out, in the second browser, open rcman: the sign-in page offers
   **Sign in with Google** and **Sign in with Microsoft**. Sign in with Microsoft as the listed
   member: rcman sends you back to the sign-in page saying Microsoft sign-in is not fully set
   up. Add the `acct` optional claim to the ID token in Microsoft Entra.
4. **A member signs in.** Open a page of rcman other than the start page, a help page, say,
   while signed out, and sign in with Microsoft as the listed member: Microsoft asks which
   account to use, then rcman shows the page asked for, signed in as the member's address.
5. **Refusals.** In the second browser, signed out, sign in with Microsoft in turn as the member
   who is not added, the guest and the account of another tenant, and press Cancel once on
   Microsoft's account picker: each comes back to the sign-in page with the words of its
   refusal (`problems.SIGN_IN_REFUSALS`), and none gets further. `journalctl -u rcman` holds no
   line for any of them.
6. **Removing a person.** With the member signed in with Microsoft in the second browser,
   remove them on the **People** page, then act in that browser: rcman refuses them as not
   allowed, and reloading the page shows the sign-in page, since the refusal deleted the
   session's cookie. Once the removal has ended, add them back.
7. **Signing out.** Signed in with Microsoft, **Sign out of rcman** ends the session: opening
   rcman again shows the sign-in page. Sign in with Google there as the administrator, then
   sign out: opening rcman again shows the sign-in page, not a session of either.
8. **A stale cookie.** With the member signed in with Microsoft in the second browser, change
   the Application (client) ID to any other GUID and save, then put it back and save: the next
   action in the second browser says the sign-in has ended, and
   **Sign in again** shows the sign-in page, where Google's sign-in works at once.
9. **The client secret replaced.** Add a second client secret in Microsoft Entra, enter it in
   the card and save, delete the first in Microsoft Entra, and sign in with Microsoft again: it
   works. Enter a client secret that is wrong and save: a Microsoft sign-in comes back to the
   sign-in page unfinished, and `journalctl -u rcman` has a `rcman.microsoft` line with
   `code=exchange_failed` and the token endpoint's error, and no secret, token or address.
   Enter the right one again.
10. **Turning it off.** With the member signed in with Microsoft in the second browser, untick
    **Allow Microsoft sign-in** and save: the next action there says the sign-in has ended, and
    **Sign in again** goes straight on to the Google sign-in, with no sign-in page between.
11. **The installed app.** Turn Microsoft sign-in on again. In the installed app (see
    [rcman as an app](#rcman-as-an-app)), signed out, sign in with Microsoft: the sign-in stays
    in the app's own window and comes back into it signed in.
12. **A web upgrade.** On an installation that has no `/etc/rcman/secret.env`, upgrade from the
    web interface to a release that writes it: afterwards the
    file is there, root's and readable by root alone, and the card offers its form.

## rcman as an app

On real devices, against an installed server: no test drives a browser's install, the
systems' fetches of the icons, or Google's or Microsoft's sign-in from an installed app.

1. **Installing.** Install rcman from Chrome on a desktop, from Chrome on Android and from
   Safari on iOS (**Add to Home Screen**), as [docs/app.md](../docs/app.md) says. Each shows
   rcman's name and icon, the maskable icon uncropped on Android, and opens on the Workspaces
   page in a window without the browser's bar.
2. **Signing in.** Signed out, open the installed app and sign in through Google, and again,
   where Microsoft sign-in is on, through Microsoft: each sign-in comes back into the app's
   window, not a browser tab, signed in.
3. **Signing in again.** Let the session end, or sign out of rcman in a browser, then act in
   the app: the page says the sign-in has ended and offers **Sign in again**, which signs in
   and comes back to the page it was on.
4. **An upgrade.** Upgrade rcman with the app open, then reload it or close and open it
   again: it loads the new build.

## A workspace's files

On an installed server, once, and again whenever the bsdtar the installer builds moves to another
version (`LIBARCHIVE_VERSION` in `installer/install.py`), with **Largest zip download (MB)** at 0 on
**Service settings**. The contract cases check the zip bsdtar writes to a pipe (see
[runtime.md](runtime.md#streams)); a zip too large for plain zip, which rests on Zip64, and the
archive tools of other systems, are checked here.

1. **A folder over 4 GiB.** In a workspace's **Terminal** tab, make a folder holding more than
   4 GiB, one file in it larger than that among smaller ones, and download it from the **Files**
   tab: the download ends whole, `unzip -t` passes the zip, and each file's size and sha256 after
   `unzip` are those in the workspace.
2. **Other systems open it.** Download a folder holding a file whose name is not plain ASCII, a
   folder inside it and a link, and open the zip in macOS's Archive Utility and in Windows
   Explorer: each lists and extracts every file with its name, and the folder with its files.

## Screens not seen yet

Some screens rcman has not seen, and so does not recognise, and some it has
seen but not what follows them; the full list, and how rcman shows them, is
under *Not seen* in [fake-claude.md](fake-claude.md). Some of them need
particular conditions. Whenever those conditions come up, keep the screen: the
whole pane, read with `tmux capture-pane` as rcman reads it, with its paths, clock
times, session IDs and version made placeholders by `sanitise` in
`devtools/fake_claude.py`, and anything else that differs from run to run, or is a
secret, replaced by hand with the fixtures' placeholders, as an
[observed screen](fake-claude.md#observed-screens),
and teach rcman and the fake to recognise it, tests first.

1. **Enabling Remote Control.** The question itself is kept as an observed
   screen. With a Claude account that has not enabled Remote Control, start a
   server: Claude asks whether to enable it. Record what the observed screen
   leaves out: the screens that follow `y`; whether Claude exits after `n` and
   asks again next time, as its documentation says, and the screen it leaves
   and the exit status then; what Ctrl+C does at the question; and whether an
   answer that arrives straight after the question is refused, as the trust
   question's is.
2. **Network loss.** With a server ready, cut the machine's network for longer
   than a server survives, then restore it. Record the screen the server ends
   on and its exit status.
3. **Expired sign-in.** With an account whose sign-in has expired — rcman
   shows the connection as expired — start a server. Record what Claude shows
   instead of the trust question or the server screen.
