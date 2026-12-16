# CLAUDE.md

A contents list: what this project is and which file answers which question.
Nothing here is duplicated from what it points at; anything longer than a short
description of a destination belongs in the file it names.

## What this is

The repository for a self-hosted web service that controls Claude Code Remote
Control servers. What it does and how far it is implemented: [README.md](README.md).

## Commands

The `make` targets, from `make setup` to `make check`, the gating and full check,
the on-demand run, `make test-container`, and what each does:
[project-knowledge/tests.md](project-knowledge/tests.md).

## Where to look

| Question | File |
|---|---|
| The rules that override everything else | [CONTRIBUTING.md](CONTRIBUTING.md) |
| The full standing rules, and where documentation goes | [project-knowledge/working-rules.md](project-knowledge/working-rules.md) |
| Taking an issue, or a task given as plain text, from plan to finished change with subagents | [.claude/skills/manage-issue/SKILL.md](.claude/skills/manage-issue/SKILL.md) |
| The agent every test run goes to: how it starts a run, waits for it and reports it | [.claude/agents/test-runner.md](.claude/agents/test-runner.md) |
| Designing or reviewing how a page looks: Anthropic's design guidance, vendored unchanged with its licence, applied within the frontend's design system | [.claude/skills/frontend-design/SKILL.md](.claude/skills/frontend-design/SKILL.md) |
| How tests are organised and run, the benchmark that measures and decides nothing, the tests' own Podman engine, the stubbed installation, what a machine or a workspace needs to run them (the repository's `.devcontainer`), the hang guard that ends a hung test, the repository guards, time in tests, the doubles a test puts in for it and the timing guard that holds the tests to it, the edit-time and pre-test hooks, the screenshots of a page (`make screenshot`) | [project-knowledge/tests.md](project-knowledge/tests.md) |
| The fake `claude`, its fixtures, what holds rcman to the real `claude`, and what to do when a check fails on a new Claude Code version | [project-knowledge/fake-claude.md](project-knowledge/fake-claude.md) |
| Workspaces: the Podman and host runtimes, each person's shared Claude sign-in, the exec channel, streams (a workspace's downloads, opened files, uploads and deletes, a folder's zip), a workspace's server, its pinned Claude Code version and states, the Terminal tab's shell, containers in a workspace and the published-port warning, the space everyone shares and its container, Docker Engine in a workspace and its daemons' clean stop, the instructions for Claude bound into every workspace, the canary, limits on memory, CPU and processes, rebuilding a workspace on its volume, stopping and starting a workspace, pausing and resuming a workspace, restoring at start | [project-knowledge/runtime.md](project-knowledge/runtime.md) |
| What a workspace, its server, its terminal, its files, the space everyone shares (`/shared`) and the containers in a workspace are, stopping and starting one, pausing and resuming one, and what Claude is told in a workspace, for colleagues | [docs/workspaces.md](docs/workspaces.md) |
| People, their uid-range slots, the allowed list, `rcman-admin`, their limits | [project-knowledge/people.md](project-knowledge/people.md) |
| Adding and removing people, limiting what they use and stopping or pausing their workspaces, for administrators | [docs/users.md](docs/users.md) |
| What the Monitor page shows of the host, its CPU and memory over time (History), rcman's own storage, each person and each workspace container, and how it is collected, Refresh among it, for administrators | [docs/monitor.md](docs/monitor.md) |
| rcman's own settings, on the Service settings page, one card for each part, for administrators | [docs/service-settings.md](docs/service-settings.md) |
| What a repository's devcontainer.json may ask of a workspace, how an image of it is built, what is refused, and how a workspace is rebuilt from it, for administrators | [docs/devcontainer.md](docs/devcontainer.md) |
| The backend: layout, requests, each area's routes (Claude Code versions, Microsoft sign-in, the terminal's WebSocket and a workspace's files among them), audit | [project-knowledge/backend.md](project-knowledge/backend.md) |
| The frontend: formatting and lint, the rules it keeps, the design system, layout, tests | [project-knowledge/frontend.md](project-knowledge/frontend.md) |
| The installer: how it is built and tested | [project-knowledge/installer.md](project-knowledge/installer.md) |
| Checks that need a real Claude account, a real machine or a real Microsoft Entra tenant: a fresh install or reinstall, a restart of the host, an upgrade, Microsoft sign-in, a workspace's large and cross-system zips | [project-knowledge/real-claude-checklist.md](project-knowledge/real-claude-checklist.md) |
| Installing, upgrading, rolling back and removing rcman, for administrators | [docs/installation.md](docs/installation.md) |
| Settings, for administrators | [docs/configuration.md](docs/configuration.md) |
| The audit trail and its retention, for administrators | [docs/audit.md](docs/audit.md) |
| What rcman writes to the system journal, and how to read it, for administrators | [docs/journal.md](docs/journal.md) |
| Connecting a Claude account, signing out of Claude and of rcman, for colleagues | [docs/claude-account.md](docs/claude-account.md) |
| Installing rcman as an app on a computer, Android or iOS, and signing in again from it, for colleagues | [docs/app.md](docs/app.md) |
| git in workspaces, for colleagues | [docs/git.md](docs/git.md) |
| A colleague's own settings, for colleagues | [docs/settings.md](docs/settings.md) |
| The Claude Code version workspaces run, rolling out another, going back and marking one as failed, for administrators | [docs/claude-version.md](docs/claude-version.md) |
| The design and the implementation plan | GitHub issues on `mollyjester/claude-rc-man` (label `design`, label `build-step`) |
