"""Docker Engine in a workspace: the tools' docker (backend/rcman/podman/docker.sh) in a workspace
that the Podman runtime made on the tests' engine from the default image, on the product's own
network (rt.NETWORK), so that a port Docker publishes is on the workspace's own addresses and
nowhere else. Root's daemon runs with the subordinate ids it derives from the workspace's maps,
which in the suites' range (tests/container/sizes.py) are not the product's; a user who is not
root runs a daemon of their own. A daemon outlives the process group of the command that started
it; a Stop (Runtime.stop_daemons and then Runtime.stop, as Workspaces.stop runs them) ends each
daemon cleanly, its containers' TERM handlers run, and after the Start the images are kept and
the first command starts the daemon again.

Nothing here reaches a registry: the images are a busybox imported from a tarball and what is
built from it.
"""

from __future__ import annotations

import re

import pytest
from rcman import runtime as rt

from installer import install as ins
from tests.container.conftest import engine_runtime
from tests.container.test_nest_in_podman import ranges, tarball
from tests.hang_guard import CONTAINER_HANG_GUARD
from tests.until import SLOW, until

DOCKER = f"{rt.TOOLS_MOUNT}/{ins.PODMAN_TOOLS}/bin/docker"
BUSYBOX = f"{rt.TOOLS_MOUNT}/bin/busybox"
# The image's own user who is not root, and a home of theirs among the workspace's homes.
USER, USER_ID = "ubuntu", 1000
USER_HOME = f"{rt.VOLUME_MOUNT}/{rt.HOME}/{USER}"
IMPORTED = "rcman-test/bb"
# The port the compose stack publishes on the workspace's loopback, and the one its web
# service serves on in its own network: both in the workspace's own network namespace alone.
PORT = 18077
SERVED = 8080
PUBLISHED = f"127.0.0.1:{PORT}:{SERVED}"
ANSWERS = f"http://127.0.0.1:{PORT}/"
SERVES = f"busybox httpd -f -p {SERVED} -h /www"
# Where the tests' build context and compose project are, in the work folder.
PROJECT = "docker-project"
# A container's command that writes /out/term when it is sent SIGTERM, once /out/up says its
# handler is set; /out is a folder of the workspace's bound into it.
TERM_HANDLED = (
    "trap 'echo ended > /out/term; exit 0' TERM; busybox touch /out/up; "
    "busybox sleep infinity & wait"
)
# Root's daemon's record (docker.sh): a new daemon has a new one.
ROOT_RECORD = f"{rt.ROOT_PODMAN_STATE}/docker/rootlesskit"

DOCKERFILE = """\
FROM scratch
COPY busybox /bin/busybox
RUN --mount=type=secret,id=s ["/bin/busybox", "test", "-s", "/run/secrets/s"]
"""

COMPOSE = f"""\
services:
  db:
    image: {IMPORTED}
    command: ["busybox", "sh", "-c", "busybox touch /ready && exec busybox sleep infinity"]
    healthcheck:
      test: ["CMD", "busybox", "test", "-e", "/ready"]
      interval: 1s
  web:
    image: {IMPORTED}
    depends_on:
      db:
        condition: service_healthy
    ports: ["{PUBLISHED}"]
    command: ["busybox", "sh", "-c",
              "busybox mkdir /www && echo answered > /www/index.html && exec {SERVES}"]
  term:
    image: {IMPORTED}
    profiles: ["term"]
    volumes: ["./out:/out"]
    command: ["busybox", "sh", "-c", "{TERM_HANDLED}"]
    healthcheck:
      test: ["CMD", "busybox", "test", "-e", "/out/up"]
      interval: 1s
"""


@pytest.fixture(scope="module")
def workspace(podman_service, default_image, engine_tools, engine_store, engine_scratch):
    """A workspace on the product's network, with a user who is not root given subordinate ids
    among the workspace's ids, as test_nest_in_podman.py gives them; the runtime, and its name."""
    runtime = engine_runtime(
        podman_service, default_image, engine_tools, engine_store, engine_scratch,
        network=rt.NETWORK,
    )  # fmt: skip
    spec = rt.Spec(rt.container_name(801), slot=2, workspace=801, person=801)
    runtime.create(spec)
    try:
        layout = runtime.layout(spec.name)
        script = (
            f"mkdir -p {USER_HOME} {layout.work}/{PROJECT} && "
            f"chown {USER_ID}:{USER_ID} {USER_HOME} && "
            f"chmod 711 {rt.VOLUME_MOUNT} {layout.home} && "
            f"printf %s '{ranges(USER, USER_ID)}' > /etc/subuid && cp /etc/subuid /etc/subgid && "
            f"cp {BUSYBOX} {layout.work}/{PROJECT}/busybox"
        )
        made = runtime.exec(spec.name, ["sh", "-c", script], cwd=layout.work)
        assert made.code == 0, made
        yield runtime, spec.name
    finally:
        runtime.remove(spec.name)
        runtime.remove_account(spec.person)


def docker(workspace, *args: str, stdin: bytes | None = None, environment: tuple[str, ...] = (),
           as_user: bool = False) -> rt.Result:  # fmt: skip
    """The tools' docker with ``args`` in the workspace's project folder, as root with the
    workspace's HOME, as every program rcman starts there has it, or as the user who is not
    root with a home of their own."""
    runtime, name = workspace
    layout = runtime.layout(name)
    if as_user:
        argv = ["setpriv", f"--reuid={USER_ID}", f"--regid={USER_ID}", "--init-groups", "env",
                "-i", f"HOME={USER_HOME}", "PATH=/usr/local/bin:/usr/bin:/bin"]  # fmt: skip
        cwd = USER_HOME
    else:
        argv = ["env", f"HOME={layout.home}"]
        cwd = f"{layout.work}/{PROJECT}"
    return runtime.exec(
        name, [*argv, *environment, DOCKER, *args], stdin=stdin, cwd=cwd,
        timeout=CONTAINER_HANG_GUARD,
    )  # fmt: skip


def ok(result: rt.Result) -> str:
    assert result.code == 0, result
    return result.out.decode()


def put(workspace, path: str, text: str) -> None:
    runtime, name = workspace
    written = runtime.exec(name, ["sh", "-c", 'cat > "$1"', "sh", path], stdin=text.encode())
    assert written.code == 0, written


def read(workspace, path: str) -> str:
    runtime, name = workspace
    return ok(runtime.exec(name, ["cat", path]))


def stopped_and_started(workspace) -> None:
    """The workspace's Stop, as Workspaces.stop runs it on the runtime, and its Start."""
    runtime, name = workspace
    runtime.stop_daemons(name)
    runtime.stop(name)
    runtime.start(name)


def test_root_imports_builds_with_a_secret_runs_a_compose_stack_and_prunes(workspace):
    runtime, name = workspace
    layout = runtime.layout(name)
    project = f"{layout.work}/{PROJECT}"
    # the first command starts root's daemon, which outlives the command's process group: the
    # next command finds the same daemon, and Docker's own server answers
    first = f"env HOME={layout.home} {DOCKER} version >/dev/null && kill -KILL 0"
    runtime.exec(name, ["sh", "-c", first], cwd=project)
    started = read(workspace, ROOT_RECORD)
    ok(docker(workspace, "import", "-", IMPORTED, stdin=tarball()))
    assert read(workspace, ROOT_RECORD) == started
    server = ok(docker(workspace, "version", "--format", "{{.Server.Platform.Name}}"))
    assert "Docker Engine" in server, server
    # BuildKit, with a secret the build reads
    put(workspace, f"{project}/Dockerfile", DOCKERFILE)
    ok(docker(workspace, "build", "--secret", "id=s,env=S", "-t", "rcman-test/built", ".",
              environment=("S=secret",)))  # fmt: skip
    # compose: one service after the other is healthy, and a published port answered at the
    # workspace's own loopback once RootlessKit has bound it there
    put(workspace, f"{project}/compose.yaml", COMPOSE)
    ok(docker(workspace, "compose", "up", "-d", "--wait"))
    fetch = ["sh", "-c", f"{BUSYBOX} wget -qO- {ANSWERS} 2>/dev/null"]
    answered = until(lambda: runtime.exec(name, fetch).out.decode().strip(), pace=SLOW)
    assert answered == "answered"
    ok(docker(workspace, "compose", "down"))
    pruned = ok(docker(workspace, "builder", "prune", "-f"))
    assert re.search(r"^Total:", pruned, re.MULTILINE), pruned
    # a Stop ends the daemon cleanly: a service's TERM handler has written into its bound
    # folder; after the Start the image is kept, and the first command starts a new daemon
    ok(docker(workspace, "compose", "--profile", "term", "up", "-d", "--wait", "term"))
    stopped_and_started(workspace)
    assert read(workspace, f"{project}/out/term") == "ended\n"
    ok(docker(workspace, "image", "inspect", IMPORTED))
    assert read(workspace, ROOT_RECORD) != started


def test_a_user_who_is_not_root_runs_a_container_with_a_daemon_of_their_own(workspace):
    runtime, name = workspace
    ok(docker(workspace, "import", "-", IMPORTED, stdin=tarball(), as_user=True))
    said = ok(docker(workspace, "run", "--rm", IMPORTED, "busybox", "echo", "ran", as_user=True))
    assert said.strip() == "ran"
    root = ok(docker(workspace, "info", "--format", "{{.DockerRootDir}}", as_user=True))
    assert root.strip() == f"{USER_HOME}/.local/share/docker"
    # a Stop ends the user's daemon cleanly too: their container's TERM handler has run, and
    # after the Start their image is kept
    out = f"{USER_HOME}/out"
    ok(docker(workspace, "run", "-d", "-v", f"{out}:/out", IMPORTED, "busybox", "sh", "-c",
              TERM_HANDLED, as_user=True))  # fmt: skip
    until(lambda: runtime.exec(name, ["test", "-e", f"{out}/up"]).code == 0)
    stopped_and_started(workspace)
    assert read(workspace, f"{out}/term") == "ended\n"
    ok(docker(workspace, "image", "inspect", IMPORTED, as_user=True))
