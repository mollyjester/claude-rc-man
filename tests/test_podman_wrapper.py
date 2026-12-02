"""The tools' podman and docker (backend/rcman/podman), run by the static busybox's shell with no
PATH, with the programs they run planted.

publish.sh: what podman, and docker where it is Podman, say of a port published in a workspace,
where a container shares the workspace's network and publishing gives it nothing. It runs here as
the wrapper runs it, sourced after the wrapper's own definitions: it uses the shell's built-ins
alone. Its lists of Podman's options are held here, by a parser, to Podman's help as recorded
from the default image's Podman.

docker.sh: docker where the image has Docker Engine, which runs Docker's CLI against the caller's
own daemon, started first in RootlessKit. Its arguments to RootlessKit and dockerd are held here
to their help as recorded from the default image's packages.

daemons.sh: what rcman runs as a workspace's root before it stops or discards the container,
which ends each user's Docker daemon its record names."""

from __future__ import annotations

import os
import re
import shlex
import signal
import subprocess
from pathlib import Path

from installer import install as ins
from tests.hang_guard import HANG_GUARD

REPO = Path(__file__).resolve().parent.parent
PODMAN_SOURCES = REPO / "backend" / "rcman" / "podman"
WRAPPER = PODMAN_SOURCES / "podman"
# The wrapper's line where it runs Docker Engine, which the image has: the first thing it does,
# after its definitions alone. What runs Podman, and publish.sh, comes after it.
DOCKER_BRANCH = 'if [ "$NAME" = docker ] && [ -x "$DOCKERD" ]; then\n'
SOURCED = f'. "$HERE/{ins.PODMAN_PUBLISH}"\n'
SOURCED_DOCKER = f'. "$HERE/{ins.PODMAN_DOCKER_SH}"\n'
# The subcommands publish.sh reads, as Podman's help is asked for them.
SUBCOMMANDS = (("run",), ("create",), ("container", "run"), ("container", "create"),
               ("pod", "create"))  # fmt: skip
# Podman's alias of --network, which its help does not show.
HIDDEN = {"--net"}
# Podman's help for each of SUBCOMMANDS and for podman itself, its global options, as recorded
# from the default image's Podman.
RECORDED = REPO / "tests" / "fakes" / "podman-help"
GLOBAL_HELP = "podman.txt"


def help_file(subcommand: tuple[str, ...]) -> str:
    return "-".join(subcommand) + ".txt"


def definitions() -> str:
    """The wrapper's own definitions: its text before it does anything."""
    text = WRAPPER.read_text(encoding="utf-8")
    return text[: text.index(DOCKER_BRANCH)]


def explained(name: str, *args: str, then: str = "echo ran") -> subprocess.CompletedProcess:
    """publish.sh run as the wrapper ``name`` (podman or docker) runs it for ``args``: after the
    wrapper's definitions, with HERE the sources, and then ``then``, as what comes after it."""
    script = f"{definitions()}HERE={shlex.quote(str(PODMAN_SOURCES))}\n{SOURCED}{then}\n"
    return subprocess.run(
        [str(ins.BUSYBOX), "sh", "-c", script, f"/opt/rcman/podman/bin/{name}", *args],
        capture_output=True, text=True, env={"PATH": "/nowhere"}, timeout=HANG_GUARD,
    )  # fmt: skip


def said(name: str, flag: str) -> str:
    return (
        f"{name}: {flag} publishes no port here: a container shares this workspace's network, so "
        "what it listens on is on the workspace's own ports; reach it at localhost:<the port it "
        "listens on>. A port its devcontainer.json lists in forwardPorts is opened by the "
        "workspace's owner from the workspace page, when an administrator has turned forwarding "
        "on\n"
    )


def test_a_published_port_is_named():
    ran = explained("podman", "run", "-p", "80:80", "img")
    assert (ran.returncode, ran.stdout) == (0, "ran\n"), ran  # and Podman runs as before
    assert ran.stderr == said("podman", "-p"), ran


# --- the lists of Podman's options -------------------------------------------------------------

# An option of Podman's help: its letter, if it has one, its name, and the kind of value it takes,
# if it takes one.
HELP_OPTION = re.compile(r"^\s+(?:-(\w), )?--([\w-]+)(?: (\S+))?(?:\s{2,}|$)")


def help_options(text: str) -> tuple[set[str], set[str], set[str]]:
    """The options a Podman help ``text`` lists: those taking a value, by name; the letters of
    those taking a value; and the letters of those taking none. One whose value may be left out
    (``string[="v"]``, a value of its own given after an = alone) takes none as the next
    argument, and is one of those taking none."""
    valued, valued_letters, letters = set(), set(), set()
    for line in text.splitlines():
        found = HELP_OPTION.match(line)
        if not found:
            continue
        letter, name, kind = found.groups()
        kind = None if kind and "[=" in kind else kind
        if kind:
            valued.add(f"--{name}")
        if letter:
            (valued_letters if kind else letters).add(letter)
    return valued, valued_letters, letters


def wrapper_options() -> dict[str, set[str]]:
    """publish.sh's own lists, and the wrapper's global options taking a value (VALUED), as
    the wrapper's shell reads them."""
    names = ("PUBLISH_VALUED", "PUBLISH_VALUED_LETTERS", "PUBLISH_LETTERS",
             "PUBLISH_GLOBAL_LETTERS", "VALUED")  # fmt: skip
    shown = explained("podman", then=" ".join(f'echo "${name}";' for name in names))
    assert shown.returncode == 0 and shown.stderr == "", shown
    values = shown.stdout.split("\n")
    return {
        "valued": set(values[0].split()),
        "valued_letters": set(values[1]),
        "letters": set(values[2]),
        "global_letters": set(values[3]),
        "global_valued": set(values[4].split()),
    }


def option_problems(helps: list[str], global_help: str) -> list[str]:
    """How publish.sh's lists are not the options of the help texts ``helps`` together, but for
    HIDDEN, which a help does not show and the wrapper knows; and how they and the wrapper's
    VALUED are not the global options of ``global_help`` that Podman takes after them."""
    asked = [help_options(text) for text in helps]
    valued = set().union(*(a[0] for a in asked))
    valued_letters = set().union(*(a[1] for a in asked))
    letters = set().union(*(a[2] for a in asked))
    own = wrapper_options()
    problems = [f"{name} is in the help, and no longer hidden" for name in sorted(valued & HIDDEN)]
    problems += [
        f"{name} takes a value, and is not listed" for name in sorted(valued - own["valued"])
    ]
    problems += [
        f"{name} is listed, and takes no value in the help"
        for name in sorted(own["valued"] - valued - HIDDEN)
    ]
    if (own["valued_letters"], own["letters"]) != (valued_letters, letters):
        problems.append(
            f"letters: listed {sorted(own['valued_letters'])} {sorted(own['letters'])}, "
            f"in the help {sorted(valued_letters)} {sorted(letters)}"
        )
    global_valued, global_valued_letters, global_letters = help_options(global_help)
    problems += [
        f"{name}, a global option, takes a value, and the wrapper's VALUED does not list it"
        for name in sorted(global_valued - own["global_valued"])
    ]
    # the global letters a subcommand does not take for one of its own
    unshadowed = (global_valued_letters | global_letters) - valued_letters - letters
    problems += [
        f"-{letter}, a global option, takes a value, which no list says"
        for letter in sorted(unshadowed & global_valued_letters)
    ]
    if own["global_letters"] != unshadowed & global_letters:
        problems.append(
            f"global letters: listed {sorted(own['global_letters'])}, "
            f"in the help {sorted(unshadowed & global_letters)}"
        )
    return problems


def recorded() -> tuple[list[str], str]:
    """The recorded helps of SUBCOMMANDS, and of podman itself."""
    helps = [(RECORDED / help_file(sub)).read_text(encoding="utf-8") for sub in SUBCOMMANDS]
    return helps, (RECORDED / GLOBAL_HELP).read_text(encoding="utf-8")


def test_the_wrappers_option_lists_are_those_of_podmans_recorded_help():
    helps, global_help = recorded()
    assert all("--publish strings" in text for text in helps)  # the control: each one read
    assert "-r, --remote" in global_help
    assert option_problems(helps, global_help) == []


def test_an_option_the_wrapper_does_not_list_is_found():
    """The twin: a recorded help with an option planted in it."""
    helps, global_help = recorded()
    planted = [helps[0] + "      --planted string   planted\n", *helps[1:]]
    assert option_problems(planted, global_help) == ["--planted takes a value, and is not listed"]


# --- docker where the image has Docker Engine: docker.sh ----------------------------------------

# The help of RootlessKit and of dockerd, recorded from the default image's packages, whose
# versions are beside them.
DOCKER_HELP = REPO / "tests" / "fakes" / "docker-help"
# An option a help lists, by name: RootlessKit's (`--copy-up value`) and dockerd's
# (`-H, --host list`).
LISTED_OPTION = re.compile(r"^\s+(?:-\w, )?--([\w-]+)", re.MULTILINE)
# What the daemon's environment is, whoever starts it, but for HOME, the caller's, and
# XDG_RUNTIME_DIR, its state folder.
DAEMON_PATH = "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin"


def launcher(then: str) -> subprocess.CompletedProcess:
    """docker.sh's definitions after the wrapper's, with HERE the sources and B the static
    busybox, and then ``then``."""
    script = (
        f"{definitions()}B={ins.BUSYBOX}\nHERE={shlex.quote(str(PODMAN_SOURCES))}\n"
        f"{SOURCED_DOCKER}{then}\n"
    )
    return subprocess.run(
        [str(ins.BUSYBOX), "sh", "-c", script, "/opt/rcman/podman/bin/docker"],
        capture_output=True, text=True, env={"PATH": "/nowhere"}, timeout=HANG_GUARD,
    )  # fmt: skip


def planted_engine(folder: Path) -> dict[str, Path]:
    """Docker Engine's programs planted in ``folder``: a dockerd, a docker CLI that records the
    DOCKER_HOST it is given and its arguments, and a rootlesskit that records its arguments and
    environment and ends."""
    programs = {
        "dockerd": "exit 1",
        "docker": f'printf "%s\\n" "$DOCKER_HOST" "$@" > {folder}/cli',
        "rootlesskit": (
            f"printf '%s\\0' \"$@\" > {folder}/rootlesskit.argv\n"
            f"{ins.BUSYBOX} cat /proc/$$/environ > {folder}/rootlesskit.env"
        ),
    }
    planted = {}
    for name, body in programs.items():
        planted[name] = folder / name
        planted[name].write_text(f"#!{ins.BUSYBOX} sh\n{body}\n")
        planted[name].chmod(0o755)
    return planted


def as_docker(folder: Path, env: dict[str, str], *args: str) -> subprocess.CompletedProcess:
    """The wrapper run as docker for ``args`` with ``env``, the Docker Engine planted in
    ``folder`` its own, and the folder of other users' state folders ``folder`` too."""
    planted = planted_engine(folder)
    text = WRAPPER.read_text(encoding="utf-8")
    cut = text.index(DOCKER_BRANCH)
    rest = text[cut:]
    assert SOURCED_DOCKER in rest
    rest = rest.replace(SOURCED_DOCKER, f"{SOURCED_DOCKER}TMP={folder}\n", 1)
    script = (
        f"{text[:cut]}B={ins.BUSYBOX}\nHERE={shlex.quote(str(PODMAN_SOURCES))}\n"
        f"DOCKERD={planted['dockerd']}\nDOCKER={planted['docker']}\n"
        f"ROOTLESSKIT={planted['rootlesskit']}\n{rest}"
    )
    return subprocess.run(
        [str(ins.BUSYBOX), "sh", "-c", script, "/opt/rcman/podman/bin/docker", *args],
        capture_output=True, text=True, env=env, timeout=HANG_GUARD,
    )  # fmt: skip


def test_a_docker_host_the_caller_set_is_the_one_docker_uses_and_no_daemon_is_started(tmp_path):
    env = {"PATH": "/nowhere", "HOME": str(tmp_path), "DOCKER_HOST": "unix:///elsewhere.sock"}
    ran = as_docker(tmp_path, env, "ps", "-a")
    assert ran.returncode == 0, ran
    assert (tmp_path / "cli").read_text().split("\n") == ["unix:///elsewhere.sock", "ps", "-a", ""]
    assert not (tmp_path / "rootlesskit.argv").exists()  # RootlessKit never ran


def unlisted(options: list[str], help_text: str) -> list[str]:
    """The names of ``options`` (``--name`` or ``--name=value``) that ``help_text`` does not
    list."""
    listed = set(LISTED_OPTION.findall(help_text))
    return [o.split("=")[0] for o in options if o.split("=")[0].removeprefix("--") not in listed]


def test_the_daemon_is_started_in_rootlesskit_with_rcmans_arguments_and_environment_alone(
    tmp_path,
):
    home = tmp_path / "home"
    home.mkdir()
    env = {"PATH": "/nowhere", "HOME": str(home), "CALLERS": "own"}
    as_docker(tmp_path, env, "version")
    state = f"{tmp_path}/rcman-docker-{os.getuid()}"
    data = f"{home}/.local/share/docker"
    argv = (tmp_path / "rootlesskit.argv").read_text().split("\0")[:-1]
    rootlesskit = [
        f"--state-dir={state}/rk", "--net=pasta", "--mtu=65520", "--port-driver=implicit",
        "--disable-host-loopback", "--copy-up=/etc", "--copy-up=/run", "--propagation=rslave",
    ]  # fmt: skip
    dockerd = [
        f"--data-root={data}", f"--exec-root={state}/exec", f"--pidfile={state}/dockerd.pid",
        f"--host=unix://{state}/docker.sock", "--add-runtime=crun=/usr/bin/crun",
        "--default-runtime=crun",
    ]  # fmt: skip
    # RootlessKit runs a shell that clears what the copied-up /run holds of the caller's
    # Docker, and then dockerd
    assert argv[:10] == [*rootlesskit, str(ins.BUSYBOX), "sh"], argv
    assert argv[10] == "-c" and "rm -f /run/docker /run/containerd /run/xtables.lock" in argv[11]
    assert argv[12:] == [str(ins.BUSYBOX), str(tmp_path / "dockerd"), *dockerd], argv
    environment = (tmp_path / "rootlesskit.env").read_text().split("\0")[:-1]
    assert sorted(environment) == [f"HOME={home}", f"PATH={DAEMON_PATH}",
                                   f"XDG_RUNTIME_DIR={state}"]  # fmt: skip
    # every option given is one the recorded help lists; and one that is not is found
    rootlesskit_help = (DOCKER_HELP / "rootlesskit.txt").read_text(encoding="utf-8")
    dockerd_help = (DOCKER_HELP / "dockerd.txt").read_text(encoding="utf-8")
    assert "--port-driver value" in rootlesskit_help and "--data-root string" in dockerd_help
    assert unlisted([*argv[:8], "--planted=1"], rootlesskit_help) == ["--planted"]
    assert unlisted(argv[:8], rootlesskit_help) == []
    assert unlisted(argv[14:], dockerd_help) == []


def daemons(folder: Path, *args: str) -> subprocess.CompletedProcess:
    """daemons.sh with ``args`` as rcman runs it, by the busybox's shell, with HERE the sources,
    B the static busybox, root's STATE a folder that is not there and the folder of other users'
    state folders ``folder``."""
    text = (PODMAN_SOURCES / ins.PODMAN_DAEMONS_SH).read_text(encoding="utf-8")
    assert SOURCED_DOCKER in text
    script = text.replace(
        SOURCED_DOCKER,
        f"B={ins.BUSYBOX}\nHERE={shlex.quote(str(PODMAN_SOURCES))}\nSTATE={folder}/root\n"
        f"{SOURCED_DOCKER}TMP={folder}\n",
        1,
    )
    return subprocess.run(
        [str(ins.BUSYBOX), "sh", "-c", script, ins.PODMAN_DAEMONS_SH, *args],
        capture_output=True, text=True, env={"PATH": "/nowhere"}, timeout=HANG_GUARD,
    )  # fmt: skip


def test_a_stop_signals_the_live_daemon_a_users_record_names_and_waits_for_it(tmp_path):
    """The record names a process that runs with its start time and is called rootlesskit: the
    busybox's sleep, run through a link of that name, which names the process, with sleep its
    argv[0], which names the applet. It is sent SIGTERM, and the stop ends once it has."""
    rootlesskit = tmp_path / "rootlesskit"
    rootlesskit.symlink_to(ins.BUSYBOX)
    child = subprocess.Popen(["sleep", "infinity"], executable=str(rootlesskit))
    try:
        stat = Path(f"/proc/{child.pid}/stat").read_text()
        start = stat.rsplit(") ", 1)[1].split()[19]
        state = tmp_path / f"rcman-docker-{os.getuid()}"
        state.mkdir(mode=0o700)
        (state / "rootlesskit").write_text(f"{child.pid}.{start}\n")
        ran = daemons(tmp_path, "stop")
        assert ran.returncode == 0, ran
        assert child.wait(timeout=HANG_GUARD) == -signal.SIGTERM
    finally:
        child.kill()
        child.wait()


def test_roots_subordinate_ids_are_every_id_of_the_workspaces_maps_but_its_own(tmp_path):
    maps, etc = tmp_path / "maps", tmp_path / "etc"
    maps.mkdir()
    etc.mkdir()
    for name in ("uid_map", "gid_map"):
        (maps / name).write_text("         0     100000      65536\n")
    ran = launcher(f"ETC={etc}\nMAPS={maps}\nroot_subids")
    assert ran.returncode == 0, ran
    assert (etc / "subuid").read_text() == (etc / "subgid").read_text() == "root:1:65535\n"
