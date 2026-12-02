"""The seccomp profile of every workspace container: Podman's own default, with ALLOWED_CALLS
allowed whatever the capabilities, as Podman's default allows each only with a capability a
workspace has not.

- ``sethostname`` and ``setdomainname``: a container nested in a workspace names its own UTS
  namespace. The default allows them only with CAP_SYS_ADMIN; the kernel still refuses them in
  the workspace's own UTS namespace.
- ``open_by_handle_at``: Podman reopens a recorded exec session's PID through it when it stops
  or removes a container, and falls back only on ESTALE. The default allows it only with
  CAP_DAC_READ_SEARCH, which a workspace never has, and without it ``podman stop`` fails inside
  a workspace while an exec session is recorded. Allowing it loosens seccomp's layer of defence
  for this call, which the default keeps from containers because of the "shocker" escape, where
  a container opened files of its host by handle. The kernel's own check still holds: without
  CAP_DAC_READ_SEARCH in the initial user namespace, which a rootless workspace never has, it
  opens by handle only a pidfd of a process the workspace can already see (the reach of
  ``pidfd_open``), a namespace the workspace is in, and a directory beneath one the workspace
  already holds, in a user and mount namespace of its own, through owners mapped there. That is
  nothing it could not open by path; shocker-style opens of files on the machine stay refused.

The installer writes it into the tools (installer/install.py ensure_podman_tools); the service
checks at its start that the one there is still the one derived from Podman's current default
(rcman/main.py), since an upgrade of Podman's profile leaves the tools' as they were. Standard
library only: the installer imports it.
"""

from __future__ import annotations

import json
from pathlib import Path

# Podman's own default profile, from golang-github-containers-common.
PODMAN_DEFAULT = Path("/usr/share/containers/seccomp.json")
# Its name in the tools (rcman/runtime.py SECCOMP).
NAME = "seccomp.json"
# The calls the workspaces' profile allows with no condition, each of which Podman's default
# allows only with a capability a workspace has not.
ALLOWED_CALLS = (
    # a container nested in a workspace names its own UTS namespace
    "sethostname",
    "setdomainname",
    # Podman reopens an exec session's PID by handle when it stops or removes a container
    "open_by_handle_at",
)


def workspace_profile(default: str) -> str:
    """The workspaces' profile, as text, from the text of Podman's ``default``: every rule as it
    is but for ALLOWED_CALLS, and one rule that allows exactly them with no condition. The
    kernel's own checks of each still apply (see the module's docstring)."""
    profile = json.loads(default)
    rules = []
    for rule in profile["syscalls"]:
        names = [n for n in rule.get("names", []) if n not in ALLOWED_CALLS]
        if names:
            rules.append({**rule, "names": names})
    rules.append(
        {
            "names": list(ALLOWED_CALLS),
            "action": "SCMP_ACT_ALLOW",
            "args": [],
            "comment": "rcman: see helpers/seccomp.py ALLOWED_CALLS",
            "includes": {},
            "excludes": {},
        }
    )
    return json.dumps({**profile, "syscalls": rules}, indent=1) + "\n"


def stale(tools: Path, default: Path = PODMAN_DEFAULT) -> str | None:
    """Why the profile in ``tools`` is not the one derived from ``default`` now, or None."""
    installed = tools / NAME
    try:
        wanted = workspace_profile(default.read_text(encoding="utf-8"))
    except (OSError, ValueError, KeyError) as error:
        return f"Podman's seccomp profile {default} cannot be read ({error})"
    try:
        found = installed.read_text(encoding="utf-8")
    except OSError:
        return f"the workspaces' seccomp profile {installed} is not there"
    if found != wanted:
        return (
            f"the workspaces' seccomp profile {installed} is not the one derived from "
            f"Podman's current {default}"
        )
    return None
