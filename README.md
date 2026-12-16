# claude-rc-man

A self-hosted web service for controlling Claude Code
[Remote Control](https://code.claude.com/docs/en/remote-control) servers on one
machine. Colleagues sign in with Google, or with Microsoft where it is set up,
make workspaces of their own — each a container, with a person's own range of
user ids — and start, stop or resume a `claude remote-control` server in any of
them. The conversations themselves happen in claude.ai/code or the Claude app.

## Status

Implemented and tested:

- **People** kept by rcman, added and removed on the People page or with
  `rcman-admin`.
- **Workspaces** as containers of rootless Podman, run by rcman's own account,
  made empty or cloned from GitHub. They keep running while rcman restarts, and
  rcman brings them back, with their servers, when it starts. Their owners stop one to free
  what it uses, and it stays stopped until they start it again, or pause one to free its CPU,
  everything in it frozen until they resume it. Administrators see everyone's, and can stop,
  pause and resume any.
- **A server in each workspace**, its screens read and the questions Claude
  asks answered.
- **One Claude sign-in per person**, which every workspace of theirs shares.
- **Instructions for Claude in every workspace**: what the workspace is, what lasts in it,
  and where the cloud environment Remote Control describes to Claude differs from it.
- **A terminal in each workspace**: a shell in the workspace's panel, as the
  container's own user, one per workspace.
- **A workspace's files in the browser**: look at images and text, download a file, or a folder or
  several files as a zip, upload files into a folder, and delete them, from the workspace's panel;
  and the same in the space everyone shares.
- **A space everyone shares**: `/shared` in every workspace, where what anyone puts is everyone's
  to read, change and delete (see [docs/workspaces.md](docs/workspaces.md#shared)).
- **Containers in a workspace**: Podman, as `podman`, in workspaces of the
  default image or of an image with Podman of its own, kept inside the workspace, sharing
  its network, or, with `--network=pasta`, on a network of their own inside it; and Docker
  Engine, as `docker`, rootless and started on first use, with Compose, BuildKit and ports
  published on the workspace's own addresses, in workspaces of the default image or of an
  image with Docker Engine of its own (elsewhere `docker` is Podman).
- **git and gh in workspaces**: each person's commit author and GitHub token shared by
  all their workspaces, for git and for `gh`, and the Changes section of a workspace's panel.
- **A repository's devcontainer.json**, read when a workspace is cloned or rebuilt: an
  image or a Dockerfile and features, built in a sandbox of their own, or
  rcman's default image, with the
  user, the environment and the lifecycle commands; what a workspace may not ask
  for is refused. A changed file is seen, and a workspace is rebuilt from it on
  its own files when its owner asks.
- **Forwarded ports**: the ports a workspace's devcontainer.json lists in `forwardPorts`,
  each opened by the workspace's owner alone in their browser, through rcman, while an
  administrator has turned forwarding on (see [docs/workspaces.md](docs/workspaces.md#ports)).
- **rcman as an app**, installed from the browser on a computer, Android or iOS, in a window
  of its own (see [docs/app.md](docs/app.md)).
- **Claude Code versions** rolled out by an administrator after checks in a
  throwaway container; servers keep the version they started with.
- **Upgrading rcman from its web interface**, off unless the installer turns it on:
  an administrator's request, carried out by a root service of the installer's.
- **Limits** on memory, CPU and processes, per person and per workspace, set by
  administrators.
- **Monitor**: what the host, each person and each workspace container use now
  (CPU, memory, processes and disk), how much of the disk is rcman's own, and charts of
  the host's CPU and memory over time, collected in the background, or at once with **Refresh**, for administrators
  (see [docs/monitor.md](docs/monitor.md)), with its settings and those of port forwarding
  on the **Service settings** page (see [docs/service-settings.md](docs/service-settings.md)).
- The backend API with its audit trail, the web interface, the installer and the
  end-to-end checks.

How to install it: [docs/installation.md](docs/installation.md). Screens of
Claude Code that rcman has not seen yet are listed in
[project-knowledge/fake-claude.md](project-knowledge/fake-claude.md). The design
decisions and the implementation steps are
[GitHub issues](https://github.com/mollyjester/claude-rc-man/issues).

## Contributing

Read [CONTRIBUTING.md](CONTRIBUTING.md) first.

## Licence

claude-rc-man is under the MIT licence: [LICENSE.md](LICENSE.md). The vendored
skill in `.claude/skills/frontend-design` keeps its own Apache-2.0 licence, in
its [LICENSE.txt](.claude/skills/frontend-design/LICENSE.txt).
