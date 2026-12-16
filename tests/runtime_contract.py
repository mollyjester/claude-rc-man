"""The cases every runtime (backend/rcman/runtime.py) must pass, whatever it is.

Not a test module. tests/test_runtime.py runs them against the host runtime, and
tests/container/test_runtime_in_podman.py the basic ones against Podman on the tests' engine,
so that the host runtime the other tests use behaves as Podman does where it matters.
``port_argv_carries_bytes_both_ways`` needs python3 in the runtime's image, as the default
workspace image and the host have it, for the listener it reaches. The ``CANARY_CASES`` need
python3 in the runtime's image too: tests/test_runtime.py runs them too, the canary in the
product's builder slot.
Each case takes a runtime and a ``spec(n)``, the n-th workspace a case may make,
and removes what it made. Python standard library and the backend only.
"""

from __future__ import annotations

import contextlib
import dataclasses
import fcntl
import io
import os
import re
import select
import shutil
import stat
import struct
import subprocess
import tempfile
import termios
import threading
import zipfile
from pathlib import Path

import pytest
from rcman import files
from rcman import runtime as rt
from rcman.channel import ChannelBroken
from rcman.runtime import TIMED_OUT

from tests.hang_guard import RUNS_OUT, tier_guard
from tests.until import until


@contextlib.contextmanager
def made(runtime: rt.Runtime, spec: rt.Spec):
    runtime.create(spec)
    try:
        yield spec.name
    finally:
        runtime.remove(spec.name)


def _sh(layout: rt.Layout, script: str) -> list[str]:
    return [layout.shell, "-c", script]


def ended_in_a_thread(call):
    """What ``call`` gave, or the error it raised, once it has run in a thread of its own
    that has ended within the tier's hang guard (rule (c)): what must end it does, and what
    must not is pushed past the guard, so the case is judged by its result, never by how long
    it took."""
    out: list = []

    def run() -> None:
        try:
            out.append((call(), None))
        except Exception as error:  # noqa: BLE001 - handed back to the case
            out.append((None, error))

    worker = threading.Thread(target=run, daemon=True)
    worker.start()
    worker.join(tier_guard())
    assert not worker.is_alive(), f"{call!r} had not ended within the hang guard"
    [(given, error)] = out
    if error is not None:
        raise error
    return given


def a_workspace_that_is_made_exists_runs_and_is_labelled(runtime, spec):
    workspace = spec(1)
    assert not runtime.exists(workspace.name)  # positive control for the absence below
    with made(runtime, workspace) as name:
        assert runtime.exists(name) and runtime.running(name)
        labels = runtime.labelled()[name]
        assert labels[rt.LABEL_WORKSPACE] == str(workspace.workspace)
        assert labels[rt.LABEL_PERSON] == str(workspace.person)
        layout = runtime.layout(name)
        for folder in (layout.work, layout.config, layout.home):
            assert runtime.exec(name, _sh(layout, f"test -d {folder}")).code == 0, folder
        assert runtime.exec(name, _sh(layout, "test -d /no/such/folder")).code != 0
    assert not runtime.exists(workspace.name)
    assert workspace.name not in runtime.labelled()


def removing_what_is_not_there_is_nothing(runtime, spec):
    workspace = spec(2)
    assert not runtime.exists(workspace.name)
    runtime.remove(workspace.name)
    assert not runtime.exists(workspace.name)


def an_exec_gets_its_input_and_answers_its_streams_and_code(runtime, spec):
    with made(runtime, spec(3)) as name:
        layout = runtime.layout(name)
        answer = runtime.exec(name, [*layout.tool("cat")], stdin=b"secret\n")
        assert answer == rt.Result(0, b"secret\n", b"")
        answer = runtime.exec(name, _sh(layout, "echo out; echo err >&2; exit 3"))
        assert answer == rt.Result(3, b"out\n", b"err\n")


def a_channel_runs_in_the_workspace(runtime, spec):
    with made(runtime, spec(4)) as name:
        layout = runtime.layout(name)
        runtime.exec(name, _sh(layout, f"echo here > {layout.work}/marker"))
        channel = runtime.channel(name)
        try:
            found = channel.run([*layout.tool("cat"), f"{layout.work}/marker"])
            assert found == rt.Result(0, b"here\n", b"")
        finally:
            channel.close()


def tmux(layout: rt.Layout, *args: str) -> list[str]:
    env = {"SHELL": layout.shell, "PATH": layout.path, "TERM": "xterm-256color"}
    if layout.terminfo:
        env["TERMINFO"] = layout.terminfo
    base = [layout.tmux, "-S", layout.tmux_socket, "-f", layout.tmux_conf]
    return layout.with_env(env, [*base, *args])


def _sessions(runtime, name, layout) -> bytes:
    channel = runtime.channel(name)
    try:
        return channel.run(tmux(layout, "list-sessions", "-F", "#{session_name}")).out
    finally:
        channel.close()


def a_tmux_server_started_through_a_channel_outlives_it_and_not_a_stop(runtime, spec):
    with made(runtime, spec(5)) as name:
        layout = runtime.layout(name)
        channel = runtime.channel(name)
        try:
            outlasts = f"sleep {3 * tier_guard():g}"
            started = channel.run(tmux(layout, "new-session", "-d", "-s", "probe", outlasts))
            assert started.code == 0, started
        finally:
            channel.close()
        until(lambda: _sessions(runtime, name, layout) == b"probe\n")
        runtime.stop(name)
        assert not runtime.running(name)
        runtime.start(name)
        assert runtime.running(name)
        assert _sessions(runtime, name, layout) == b""


def a_workspaces_files_outlive_a_stop(runtime, spec):
    with made(runtime, spec(6)) as name:
        layout = runtime.layout(name)
        runtime.exec(name, _sh(layout, f"echo kept > {layout.work}/file"))
        runtime.stop(name)
        runtime.start(name)
        assert runtime.exec(name, [*layout.tool("cat"), f"{layout.work}/file"]).out == b"kept\n"


def ending_dockers_daemons_where_none_runs_succeeds(runtime, spec):
    """What a Stop and a Rebuild do first: a workspace with no Docker daemon is left running."""
    with made(runtime, spec(25)) as name:
        runtime.stop_daemons(name)
        assert runtime.running(name)


def a_stop_ends_a_channels_request_in_flight(runtime, spec):
    """A stop ends every exec in the workspace, a channel's shell among them: a request in flight
    has failed as broken by the time the stop is done, rather than waiting on a workspace that
    stopped under it. Its FIFOs are in the work folder, and go with the workspace. The request
    may wait twice the hang guard, so that the case is judged by whether the stop ended it,
    never by its own timeout (rule (c))."""
    with made(runtime, spec(20)) as name:
        layout = runtime.layout(name)
        assert layout.busybox, "mkfifo is busybox's here"
        signal, hold = f"{layout.work}/signal", f"{layout.work}/hold"
        fifos = runtime.exec(name, [layout.busybox, "mkfifo", signal, hold])
        assert fifos.code == 0, fifos
        channel = runtime.channel(name)
        failed: list = []

        def request():
            script = f"echo running > {signal}; read line < {hold}"  # held: no one writes it
            try:
                channel.run(_sh(layout, script), timeout=2 * tier_guard())
            except Exception as error:  # noqa: BLE001 - whichever it is, the case says
                failed.append(error)

        asking = threading.Thread(target=request, daemon=True)
        asking.start()
        try:
            # Answered once the request's command has opened the FIFO: it is running.
            said = runtime.exec(name, [*layout.tool("cat"), signal], timeout=tier_guard())
            assert said == rt.Result(0, b"running\n", b""), said
            runtime.stop(name)
            asking.join(tier_guard())  # judged once the stop is done
            assert not asking.is_alive(), "the request outlived the stop"
            assert len(failed) == 1 and isinstance(failed[0], ChannelBroken), failed
        finally:
            channel.close()  # ends the shell, if the stop left it
            asking.join(tier_guard())


def a_whole_process_group_is_ended_by_kill_group_of(runtime, spec):
    with made(runtime, spec(7)) as name:
        layout = runtime.layout(name)
        pids = f"{layout.work}/pids"
        group = (
            f"setsid {layout.shell} -c 'sleep {3 * tier_guard():g} & echo $$ $! > {pids}; wait' "
            "</dev/null >/dev/null 2>&1 &"
        )
        assert runtime.exec(name, _sh(layout, group)).code == 0

        def written():
            found = runtime.exec(name, [*layout.tool("cat"), pids]).out.split()
            return found if len(found) == 2 else None

        found = until(written)
        leader, child = (int(pid) for pid in found)
        alive = [*layout.tool("kill"), "-0"]
        assert runtime.exec(name, [*alive, str(leader)]).code == 0  # positive control
        assert runtime.exec(name, [*alive, str(child)]).code == 0
        assert runtime.exec(name, layout.kill_group_of(leader)).code == 0
        until(lambda: runtime.exec(name, [*alive, str(child)]).code != 0)


def _credentials(layout: rt.Layout) -> str:
    return f"{layout.config}/{rt.CREDENTIALS}"


def _read(runtime, name: str) -> bytes:
    layout = runtime.layout(name)
    found = runtime.exec(name, [*layout.tool("cat"), _credentials(layout)])
    assert found.code == 0, found
    return found.out


def _write_in_place(runtime, name: str, text: str) -> None:
    layout = runtime.layout(name)
    written = runtime.exec(name, _sh(layout, f"printf %s {text} > {_credentials(layout)}"))
    assert written.code == 0, written


def a_persons_workspaces_share_one_credentials_file_written_in_place(runtime, spec):
    first = spec(8)
    second = dataclasses.replace(spec(9), slot=first.slot, person=first.person)
    other = spec(10)
    try:
        with made(runtime, first) as a:
            assert runtime.read_account(first.person, first.slot) == b""  # made empty
            _write_in_place(runtime, a, "signed-in")
            with made(runtime, second) as b, made(runtime, other) as c:
                assert _read(runtime, b) == b"signed-in"  # made after it was written
                assert _read(runtime, c) == b""  # another person's is their own
                _write_in_place(runtime, b, "re")  # shorter: nothing of the old is left
                assert _read(runtime, a) == b"re"  # made before, it sees the change
                assert runtime.read_account(first.person, first.slot) == b"re"
                assert runtime.read_account(other.person, other.slot) == b""
                runtime.clear_account(first.person, first.slot)  # emptied in place
                assert _read(runtime, a) == _read(runtime, b) == b""
    finally:
        runtime.remove_account(first.person)
        runtime.remove_account(other.person)


def a_sign_in_container_has_the_persons_file_and_is_no_workspace(runtime, spec):
    who = spec(11)
    name = runtime.start_sign_in(who.person, who.slot, seconds=2 * tier_guard())  # outlasts it
    try:
        assert runtime.exists(name) and runtime.running(name)
        assert name not in runtime.labelled()  # restore never takes it for an orphan
        layout = runtime.layout(name)
        for folder in (layout.work, layout.config, layout.home):
            assert runtime.exec(name, _sh(layout, f"test -d {folder}")).code == 0, folder
        assert _read(runtime, name) == b""
        _write_in_place(runtime, name, "signed-in")
        assert runtime.read_account(who.person, who.slot) == b"signed-in"
        channel = runtime.channel(name)
        try:
            found = channel.run([*layout.tool("cat"), _credentials(layout)])
            assert found == rt.Result(0, b"signed-in", b"")
        finally:
            channel.close()
    finally:
        runtime.end_sign_in(name)
    assert not runtime.exists(name)
    runtime.end_sign_in(name)  # ending one that is gone is nothing
    assert runtime.read_account(who.person, who.slot) == b"signed-in"  # it outlives it
    runtime.remove_account(who.person)
    runtime.remove_account(who.person)  # removing one that is gone is nothing
    assert runtime.read_account(who.person, who.slot) == b""  # never the old one again
    runtime.remove_account(who.person)


def _git_dir(layout: rt.Layout) -> str:
    return f"{layout.home}/.config/git"


def _git_file(runtime, name: str, file: str) -> rt.Result:
    layout = runtime.layout(name)
    return runtime.exec(name, [*layout.tool("cat"), f"{_git_dir(layout)}/{file}"])


def a_persons_workspaces_share_one_git_directory_written_by_rename(runtime, spec):
    first = spec(12)
    second = dataclasses.replace(spec(13), slot=first.slot, person=first.person)
    other = spec(14)
    try:
        # With no workspace at all, and so before the account's folder is bound anywhere.
        runtime.put_account(first.person, first.slot, "config", b"before\n")
        with made(runtime, first) as a:
            assert _git_file(runtime, a, "config") == rt.Result(0, b"before\n", b"")
            runtime.put_account(first.person, first.slot, "config", b"after, and longer\n")
            runtime.put_account(first.person, first.slot, "credential", b"password=x\n")
            assert _git_file(runtime, a, "config").out == b"after, and longer\n"  # a running one
            runtime.put_account(first.person, first.slot, "credential", b"")  # emptied
            assert _git_file(runtime, a, "credential") == rt.Result(0, b"", b"")
            layout = runtime.layout(a)
            for file in rt.ACCOUNT_FILES:  # every file rcman writes there
                runtime.put_account(first.person, first.slot, file, f"{file} of 12\n".encode())
                assert _git_file(runtime, a, file).out == f"{file} of 12\n".encode(), file
                mode = runtime.exec(a, _sh(layout, f"stat -c %a {_git_dir(layout)}/{file}"))
                assert mode.out.strip() == b"600", (file, mode)
            with made(runtime, second) as b, made(runtime, other) as c:
                for file in rt.ACCOUNT_FILES:
                    assert _git_file(runtime, b, file).out == f"{file} of 12\n".encode(), file
                    # another person's are their own
                    assert _git_file(runtime, c, file).out != f"{file} of 12\n".encode(), file
                # and a person's folder has gh's configuration from its first workspace on
                assert _git_file(runtime, c, "config.yml").out == rt.GH_CONFIG.encode()
                # A workspace replaces a file in the directory by a rename, which a bound
                # file does not allow.
                swap = f"cd {_git_dir(layout)} && echo mine > t.new && mv -f t.new t"
                assert runtime.exec(b, _sh(runtime.layout(b), swap)).code == 0
                assert _git_file(runtime, a, "t").out == b"mine\n"
    finally:
        runtime.remove_account(first.person)
        runtime.remove_account(other.person)


def a_git_file_is_a_name_in_the_directory_and_nothing_else(runtime, spec):
    who = spec(12)
    try:
        for name in ("../config", "a/b", "", ".", "credential.new", "other"):
            try:
                runtime.put_account(who.person, who.slot, name, b"x")
            except ValueError:
                continue
            raise AssertionError(f"{name!r} was written")
    finally:
        runtime.remove_account(who.person)


def an_exec_that_outlasts_its_timeout_fails(runtime, spec):
    """An exec whose timeout, 0, has run out at any speed (rule (a)) against a program that
    outlasts the case (rule (g)) fails, in a thread that ends within the hang guard: an exec
    that waited for the program instead would still be running there."""
    with made(runtime, spec(13)) as name:
        layout = runtime.layout(name)
        outlasting = _sh(layout, f"exec sleep {3 * tier_guard():g}")
        with pytest.raises(rt.RuntimeFailed):
            ended_in_a_thread(lambda: runtime.exec(name, outlasting, timeout=0))
        assert runtime.exec(name, _sh(layout, "echo after")).out == b"after\n"  # still usable


def the_timeout_tool_ends_a_program_that_outlasts_it_and_one_that_ignores_term(runtime, spec):
    """The tool given RUNS_OUT, against a program that outlasts the case and one that also
    ignores TERM (rule (a)), ends each, in a thread that ends within the hang guard while the
    exec's own timeout is twice it (rule (c)); given the guard, it lets a program that ends keep
    its status (rule (b))."""
    with made(runtime, spec(13)) as name:
        layout = runtime.layout(name)
        timeout = [*layout.tool("timeout"), "-s", "TERM", "-k", f"{RUNS_OUT}"]
        # exec, so that nothing is left behind holding the exec's streams open
        sleeping = f"exec sleep {3 * tier_guard():g}"
        ignoring = _sh(layout, f"trap '' TERM; {sleeping}")
        for argv in (_sh(layout, sleeping), ignoring):
            ended = ended_in_a_thread(
                lambda argv=argv: runtime.exec(
                    name, [*timeout, f"{RUNS_OUT}", *argv], timeout=2 * tier_guard()
                )
            )
            assert ended.code in TIMED_OUT, ended  # GNU timeout's and busybox's differ
        done = runtime.exec(name, [*timeout, f"{tier_guard():g}", *_sh(layout, "exit 7")])
        assert done.code == 7  # a program that ends in time keeps its status
        missing = runtime.exec(name, [*timeout, f"{tier_guard():g}", "no-such-program"])
        assert missing.code == 127, missing
        # A program named without a path is found on the PATH of the environment it is
        # given, as git is when a repository's verbs run it.
        listing = [*timeout, f"{tier_guard():g}", "ls", "/"]
        listing = layout.with_env({"PATH": layout.path}, listing)
        assert runtime.exec(name, listing).code == 0


def an_exec_runs_in_the_folder_it_is_given(runtime, spec):
    with made(runtime, spec(11)) as name:
        layout = runtime.layout(name)
        pwd = _sh(layout, "pwd")
        asked = runtime.exec(name, pwd, cwd=layout.home)
        assert asked.out.decode().strip() == layout.home and asked.code == 0
        missing = runtime.exec(name, pwd, cwd=f"{layout.work}/no/such/folder")
        assert missing.code != 0


def an_exec_that_prints_a_great_deal_keeps_only_the_tail_it_is_asked_to(runtime, spec):
    with made(runtime, spec(14)) as name:
        layout = runtime.layout(name)
        script = "i=0; while [ $i -lt 3000 ]; do echo line-$i-xxxxxxxxxxxxxxxx; i=$((i+1)); done"
        both = _sh(layout, f"{script}; {script} >&2; exit 3")
        kept = runtime.exec(name, both, keep=500)
        assert kept.code == 3
        for stream in (kept.out, kept.err):
            assert len(stream) <= 500
            assert stream.endswith(b"line-2999-xxxxxxxxxxxxxxxx\n") and b"line-0-" not in stream
        whole = runtime.exec(name, both)  # the control: without keep, all of it
        assert len(whole.out) > 50_000 and whole.code == 3
        short = runtime.exec(name, _sh(layout, "echo small"), keep=500)
        assert short == rt.Result(0, b"small\n", b"")


def a_discarded_workspace_keeps_its_volume_and_is_made_again_on_it(runtime, spec):
    workspace = spec(12)
    try:
        runtime.create(workspace)
        layout = runtime.layout(workspace.name)
        written = runtime.exec(workspace.name, _sh(layout, f"echo kept > {layout.work}/file"))
        assert written.code == 0, written
        runtime.discard(workspace.name)
        assert not runtime.exists(workspace.name)
        assert workspace.name not in runtime.labelled()
        runtime.discard(workspace.name)  # nothing more to do the second time
        runtime.create(workspace)
        assert runtime.exists(workspace.name) and runtime.running(workspace.name)
        assert workspace.name in runtime.labelled()
        read = runtime.exec(workspace.name, [*layout.tool("cat"), f"{layout.work}/file"])
        assert read == rt.Result(0, b"kept\n", b"")
        runtime.remove(workspace.name)  # a remove takes the volume with it
        runtime.create(workspace)
        gone = runtime.exec(workspace.name, [*layout.tool("cat"), f"{layout.work}/file"])
        assert gone.code != 0
    finally:
        runtime.remove(workspace.name)
    assert not runtime.exists(workspace.name)


def a_volume_left_for_one_person_is_not_adopted_for_another(runtime, spec):
    workspace = spec(14)
    other = dataclasses.replace(workspace, person=workspace.person + 100, slot=workspace.slot)
    try:
        runtime.create(workspace)
        runtime.discard(workspace.name)  # its volume stays, labelled for its person
        with pytest.raises(rt.RuntimeFailed) as refused:
            runtime.create(other)
        assert "another person" in str(refused.value)
        assert not runtime.exists(workspace.name)  # nothing was made on it
        runtime.create(workspace)  # the person it belongs to gets it back
        assert runtime.exists(workspace.name)
    finally:
        runtime.remove(workspace.name)
    assert not runtime.exists(workspace.name)


def a_volume_of_another_install_is_not_adopted_by_the_same_person(runtime, spec):
    workspace = dataclasses.replace(spec(14), install="a" * 32)
    other = dataclasses.replace(workspace, install="b" * 32)
    try:
        runtime.create(workspace)
        runtime.discard(workspace.name)
        with pytest.raises(rt.RuntimeFailed):
            runtime.create(other)  # the same person, from a database that is not this one
        assert not runtime.exists(workspace.name)
        runtime.create(workspace)
        assert runtime.exists(workspace.name)
    finally:
        runtime.remove(workspace.name)


def collecting_images_never_takes_the_one_a_container_is_made_from(runtime, spec):
    workspace = spec(15)
    with made(runtime, workspace) as name:
        before = runtime.default_image_id()
        runtime.collect_images(set(), set())  # nothing is kept by anyone's word
        assert runtime.exists(name) and runtime.running(name)
        if before:  # a runtime with images: the one the container is made from is still there
            assert runtime.has_image(before)
    assert not runtime.exists(workspace.name)


def discarding_what_is_not_there_is_nothing(runtime, spec):
    workspace = spec(13)
    assert not runtime.exists(workspace.name)  # positive control for the absence below
    runtime.discard(workspace.name)
    assert not runtime.exists(workspace.name)


def _plant_build(runtime: rt.Runtime, workspace: int) -> None:
    """What a build in progress that rcman then lost leaves: a builder's volume carrying the
    label, and an image named for the workspace. A runtime is planted by its own means: the host
    runtime by what it keeps in memory, Podman by a labelled volume and a tag."""
    if isinstance(runtime, rt.HostRuntime):
        runtime.builder_ids.add(workspace)
        runtime.built[workspace] = rt.built_name(workspace)
        runtime.images[rt.built_name(workspace)] = rt.ImageFacts()
    else:
        runtime._podman(
            "volume",
            "create",
            f"--label={rt.LABEL_BUILDER}={workspace}",
            f"rcman-build-{workspace}",
        )
        runtime._podman("tag", runtime.config.image, rt.built_name(workspace))


def _plant_image(runtime: rt.Runtime, workspace: int, tag: str, image_id: str) -> str:
    """An image named ``built_name(workspace, tag)``, with no builder. The host runtime is given
    the id ``image_id``; Podman names its default image, whose id is its own."""
    name = rt.built_name(workspace, tag)
    if isinstance(runtime, rt.HostRuntime):
        (runtime.built if tag == rt.BUILT_TAG else runtime.next_built)[workspace] = name
        runtime.images[name] = rt.ImageFacts(id=image_id)
    else:
        runtime._podman("tag", runtime.config.image, name)
    return name


def removing_a_build_that_is_not_there_is_nothing(runtime, spec):
    workspace = 9100
    assert workspace not in runtime.builders() and workspace not in runtime.built_images()
    runtime.remove_build(workspace)
    runtime.remove_build(workspace, image=True)
    runtime.remove_build(workspace, image=True, image_tag=rt.NEXT_TAG)
    assert workspace not in runtime.builders() and workspace not in runtime.built_images()
    assert workspace not in runtime.next_images()


def a_next_image_and_the_built_one_are_listed_apart_and_removed_apart(runtime, spec):
    workspace = 9103
    try:
        latest = _plant_image(runtime, workspace, rt.BUILT_TAG, "a" * 64)
        upcoming = _plant_image(runtime, workspace, rt.NEXT_TAG, "b" * 64)
        assert latest != upcoming
        assert runtime.built_images()[workspace] == latest
        assert runtime.next_images()[workspace] == upcoming
        assert upcoming not in runtime.built_images().values()
        assert latest not in runtime.next_images().values()
        runtime.remove_build(workspace, image=True, image_tag=rt.NEXT_TAG)
        assert workspace not in runtime.next_images()
        assert runtime.built_images()[workspace] == latest and runtime.has_image(latest)
        _plant_image(runtime, workspace, rt.NEXT_TAG, "b" * 64)
        runtime.remove_build(workspace, image=True)  # the built tag's, as before
        assert workspace not in runtime.built_images()
        assert runtime.next_images()[workspace] == upcoming and runtime.has_image(upcoming)
    finally:
        runtime.remove_build(workspace, image=True)
        runtime.remove_build(workspace, image=True, image_tag=rt.NEXT_TAG)


def promoting_moves_the_next_image_to_the_built_name_and_again_is_nothing(runtime, spec):
    workspace = 9104
    try:
        with pytest.raises(rt.RuntimeFailed):
            runtime.promote_build(workspace)  # neither image: nothing to promote
        _plant_image(runtime, workspace, rt.BUILT_TAG, "a" * 64)
        upcoming = _plant_image(runtime, workspace, rt.NEXT_TAG, "b" * 64)
        new = runtime.image_facts(upcoming).id
        assert new  # the positive control for the comparison below
        latest = runtime.promote_build(workspace)
        assert latest == rt.built_name(workspace)
        assert workspace not in runtime.next_images() and not runtime.has_image(upcoming)
        assert runtime.built_images()[workspace] == latest
        assert runtime.image_facts(latest).id == new
        assert runtime.promote_build(workspace) == latest  # a second time is nothing
        assert runtime.built_images()[workspace] == latest
        assert runtime.image_facts(latest).id == new and workspace not in runtime.next_images()
    finally:
        runtime.remove_build(workspace, image=True)
        runtime.remove_build(workspace, image=True, image_tag=rt.NEXT_TAG)


def has_volume_follows_the_volume_and_not_the_container(runtime, spec):
    workspace = spec(17)
    assert not runtime.has_volume(workspace.workspace)
    try:
        runtime.create(workspace)
        assert runtime.has_volume(workspace.workspace)  # the positive control
        runtime.discard(workspace.name)
        assert not runtime.exists(workspace.name) and runtime.has_volume(workspace.workspace)
    finally:
        runtime.remove(workspace.name)
    assert not runtime.has_volume(workspace.workspace)


def a_build_that_is_there_is_listed_and_goes_with_or_without_its_image(runtime, spec):
    workspace = 9101
    _plant_build(runtime, workspace)
    try:
        assert workspace in runtime.builders()  # the positive control for the absences below
        assert runtime.built_images()[workspace] == rt.built_name(workspace)
        runtime.remove_build(workspace)  # the builder and its volume, not the image
        assert workspace not in runtime.builders()
        assert runtime.built_images()[workspace] == rt.built_name(workspace)
        runtime.remove_build(workspace)  # nothing more to do the second time
        assert workspace in runtime.built_images()
        runtime.remove_build(workspace, image=True)
        assert workspace not in runtime.built_images()
        runtime.remove_build(workspace, image=True)
        assert workspace not in runtime.builders() and workspace not in runtime.built_images()
    finally:
        runtime.remove_build(workspace, image=True)


def a_builder_and_an_image_are_removed_in_one_call_when_asked(runtime, spec):
    workspace = 9102
    _plant_build(runtime, workspace)
    try:
        assert workspace in runtime.builders() and workspace in runtime.built_images()
        runtime.remove_build(workspace, image=True)
        assert workspace not in runtime.builders() and workspace not in runtime.built_images()
    finally:
        runtime.remove_build(workspace, image=True)


def a_good_candidate_passes_the_canary(runtime, spec):
    """The candidate is a folder with the one file, which anyone may read and run; a good one
    fails no check. The canary container is no workspace, and nothing of it is left."""
    from helpers import claude_checks
    from tests import claude_download

    folder = Path(tempfile.mkdtemp(prefix="canary-candidate-"))
    try:
        claude_download.candidate(folder, "7.6.5")
        assert runtime.run_canary(folder, rt.CANARY_NAME, "7.6.5") == {}
        # positive control: the same call names the checks a candidate fails
        claude_download.candidate(folder, "7.6.5", kind="broken")
        failed = runtime.run_canary(folder, rt.CANARY_NAME, "7.6.5")
        assert set(failed) == {name for name, _ in claude_checks.CHECKS}
        assert rt.CANARY_NAME not in runtime.labelled()
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def a_broken_candidate_names_the_checks_it_fails_with_their_reports(runtime, spec):
    from tests import claude_download

    folder = Path(tempfile.mkdtemp(prefix="canary-candidate-"))
    try:
        claude_download.candidate(folder, "7.6.5", kind="broken")
        failed = runtime.run_canary(folder, rt.CANARY_NAME, "7.6.5")
        assert failed and all(set(entry) == {"lines", "more"} for entry in failed.values())
        assert all(entry["lines"] for entry in failed.values())
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def ending_a_canary_that_is_not_there_is_nothing(runtime, spec):
    runtime.end_canary(rt.CANARY_NAME)
    runtime.end_canary(rt.CANARY_NAME)


def _read_until(master: int, pattern: bytes) -> re.Match:
    """Read the terminal ``master`` until ``pattern`` is in what it printed."""
    seen, closed = b"", False

    def looked() -> bool:
        nonlocal seen, closed
        while not closed and select.select([master], [], [], 0)[0]:
            try:
                seen += os.read(master, 65536)
            except OSError:  # every writer has closed it
                closed = True
        return closed or re.search(pattern, seen) is not None

    until(looked)
    found = re.search(pattern, seen)
    assert found, seen[-2000:]
    return found


def a_terminal_runs_a_shell_on_its_pty_as_the_user_and_writes_its_pidfile(runtime, spec):
    """``terminal_argv``, run on a pseudo-terminal as the Terminal tab runs it: an interactive
    shell in the work folder, with the size of the pty, the workspace's environment, SHELL the
    shell that runs, and the pidfile naming that shell, the leader of its own session, by its
    id and start time as the workspace sees them."""
    with made(runtime, spec(5)) as name:
        layout = runtime.layout(name)
        folder = f"{layout.run}/{rt.TERMINALS}"
        assert runtime.exec(name, [*layout.tool("mkdir"), "-p", folder]).code == 0
        pidfile = f"{folder}/0123456789abcdef.pid"
        launch = runtime.terminal_argv(name, layout, pidfile)
        master, slave = os.openpty()
        fcntl.ioctl(slave, termios.TIOCSWINSZ, struct.pack("HHHH", 33, 111, 0, 0))
        proc = subprocess.Popen(
            launch.argv, stdin=slave, stdout=slave, stderr=slave, env=launch.env
        )
        os.close(slave)
        try:
            os.write(master, b"echo at-$((40+2))-$$-$(stty size)-$(pwd)\r")
            found = _read_until(master, rb"at-42-(\d+)-(\d+ \d+)-(\S+)\r\n")
            shell, size, folder_ = int(found[1]), found[2].decode(), found[3].decode()
            assert (size, folder_) == ("33 111", layout.work)
            os.write(
                master, b'echo "home=$HOME" "term=$TERM" "same=$([ "$0" = "$SHELL" ] && echo y)"\r'
            )
            _read_until(
                master, rf"home={re.escape(layout.home)} term=xterm-256color same=y".encode()
            )
            written = runtime.exec(name, [*layout.tool("cat"), pidfile]).out.decode()
            pid, start = written.split()
            assert written == f"{pid} {start}\n" and int(pid) == shell
            stat = runtime.exec(name, [*layout.tool("cat"), f"/proc/{shell}/stat"]).out.decode()
            fields = stat.rpartition(")")[2].split()
            assert (int(fields[3]), fields[19]) == (shell, start)  # its session's leader
            os.write(master, b"exit 5\r")
            assert proc.wait(timeout=tier_guard()) == 5
        finally:
            os.close(master)
            if proc.poll() is None:
                proc.kill()
            proc.wait()


# Run by the workspace's python3 with the runtime folder: listens on 127.0.0.1 on a port the
# kernel gives, which it writes to ``listener.port`` there, and takes one connection; reads
# <size> bytes, answers them reversed, reads on to the end of file, and then writes to
# ``listener.eof`` how much it read before and after it answered.
PORT_LISTENER = r"""
import os, socket, sys
folder, size = sys.argv[1], int(sys.argv[2])
made = socket.socket()
made.bind(("127.0.0.1", 0))
made.listen(1)
with open(folder + "/listener.tmp", "w") as f:
    f.write(str(made.getsockname()[1]))
os.rename(folder + "/listener.tmp", folder + "/listener.port")
peer, _ = made.accept()
got = b""
while len(got) < size and (chunk := peer.recv(65536)):
    got += chunk
peer.sendall(got[::-1])
rest = 0
try:
    while chunk := peer.recv(65536):
        rest += len(chunk)
except OSError:
    pass
with open(folder + "/listener.tmp", "w") as f:
    f.write(f"{len(got)} {rest}")
os.rename(folder + "/listener.tmp", folder + "/listener.eof")
peer.close()
"""
# Bytes each way: more than a pipe holds, so neither side can have taken them whole.
PORT_BYTES = 256 * 1024


def _read_in(runtime, name: str, path: str) -> bytes:
    """The file ``path`` of the workspace, once it is there."""
    layout = runtime.layout(name)

    def there():
        found = runtime.exec(name, [*layout.tool("cat"), path])
        return found if found.code == 0 else None

    return until(there).out


def _alive_in(runtime, name: str, pid: int) -> bool:
    layout = runtime.layout(name)
    return runtime.exec(name, _sh(layout, f"test -d /proc/{pid}")).code == 0


def port_argv_carries_bytes_both_ways(runtime, spec):
    """``port_argv``, run as the forwarding server runs it: its client writes bytes, more than a
    pipe holds, in a thread, reads the listener's whole answer, then closes its input; the answer
    is exact, the listener reads its end of file after everything it was sent, the pidfile names
    a live process while the relay runs, and once the client's input is closed the relay ends by
    itself, leaving that process gone and nothing reading or writing the client's pipes."""
    with made(runtime, spec(19)) as name:
        layout = runtime.layout(name)
        pidfile = rt.forward_pidfile(layout)
        with pytest.raises(ValueError):  # a pidfile that is not one of a relay is refused
            runtime.port_argv(name, 80, f"{layout.run}/terminals/0123456789abcdef.pid")
        with pytest.raises(ValueError):
            runtime.port_argv(name, True, pidfile)
        started = runtime.exec(name, _sh(layout, 'python3 -c "$1" "$2" "$3" </dev/null '
                                         '>/dev/null 2>&1 & echo $!') + [
            "sh", PORT_LISTENER, layout.run, str(PORT_BYTES)])  # fmt: skip
        assert started.code == 0, started
        listener = int(started.out.decode().strip())
        try:
            port = int(_read_in(runtime, name, f"{layout.run}/listener.port"))
            launch = runtime.port_argv(name, port, pidfile)
            relay = subprocess.Popen(
                launch.argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                stderr=subprocess.PIPE, env=launch.env,
            )  # fmt: skip
            try:
                sent = os.urandom(PORT_BYTES)

                def write() -> None:
                    relay.stdin.write(sent)
                    relay.stdin.flush()

                writer = threading.Thread(target=write, daemon=True)
                writer.start()
                back, parts = b"", []
                while len(back) < PORT_BYTES and (part := relay.stdout.read1(65536)):
                    parts.append(part)
                    back = b"".join(parts)
                writer.join(timeout=tier_guard())
                assert back == sent[::-1]
                shell = int(_read_in(runtime, name, pidfile))
                assert _alive_in(runtime, name, shell)  # the positive for its end below
                relay.stdin.close()
                assert relay.wait(timeout=tier_guard()) is not None
                assert relay.stdout.read() == b""
            finally:
                if relay.poll() is None:
                    relay.kill()
                relay.wait()
                for stream in (relay.stdin, relay.stdout, relay.stderr):
                    stream.close()
            eof = _read_in(runtime, name, f"{layout.run}/listener.eof").decode()
            assert eof.split()[0] == str(PORT_BYTES), eof
            until(lambda: not _alive_in(runtime, name, shell))  # the relay's shell is gone
        finally:
            runtime.exec(name, [*layout.tool("kill"), "-KILL", str(listener)])


def _named(channel, layout: rt.Layout, pidfile: str) -> tuple[bytes, bytes]:
    """The id and start time a stream's pidfile holds, as its launcher wrote them."""
    read = channel.run([*layout.tool("cat"), pidfile])
    assert read.code == 0, read
    pid, start = read.out.split()
    return pid, start


def _runs_as_named(channel, layout: rt.Layout, pid: bytes, start: bytes) -> bool:
    """Whether the process ``pid`` runs in the workspace, started at ``start``: not one that has
    ended and waits to be reaped (Z), nor another given the same id since."""
    stat = channel.run([*layout.tool("cat"), f"/proc/{pid.decode()}/stat"])
    if stat.code != 0:
        return False
    fields = stat.out.rpartition(b")")[2].split()
    return fields[0] != b"Z" and fields[19] == start


def _there(channel, layout: rt.Layout, path: str) -> bool:
    return channel.run(_sh(layout, f"test -e {path}")).code == 0


def _read_until_end(stream: rt.Stream) -> bytes:
    """Everything the stream's program writes, up to its end."""
    parts = []
    while part := stream.read(65536, idle=tier_guard()):
        parts.append(part)
    return b"".join(parts)


def a_stream_passes_bytes_both_ways_as_they_come_and_its_process_ends_with_it(runtime, spec):
    """A stream's program is up, and named by its pidfile, once the stream is ready; a byte
    written comes back through ``cat`` while its input is still open, so nothing holds it back;
    the end of its input ends it with 0. A stream ended while its program still runs - one that
    would outlive the end of its input - leaves no process its pidfile named, and no pidfile."""
    with made(runtime, spec(21)) as name:
        layout = runtime.layout(name)
        channel = runtime.channel(name)
        try:
            stream = runtime.stream(name, layout.tool("cat"), rt.transfer_pidfile(layout))
            try:
                stream.ready(tier_guard())
                pid, start = _named(channel, layout, stream.pidfile)
                assert _runs_as_named(channel, layout, pid, start)
                stream.write(b"a", idle=tier_guard())
                assert stream.read(1, idle=tier_guard()) == b"a"
                stream.close_input()
                assert stream.read(1, idle=tier_guard()) == b""
                assert stream.wait(tier_guard()) == 0
            finally:
                stream.end(channel.run)
            assert not _there(channel, layout, stream.pidfile)
            outlasting = _sh(layout, f"echo part; exec sleep {3 * tier_guard():g}")
            held = runtime.stream(name, outlasting, rt.transfer_pidfile(layout))
            try:
                held.ready(tier_guard())
                held.close_input()  # its program goes on without it
                pid, start = _named(channel, layout, held.pidfile)
                said = b""
                while len(said) < 5 and (part := held.read(5 - len(said), idle=tier_guard())):
                    said += part
                assert said == b"part\n"
                assert _runs_as_named(channel, layout, pid, start)  # the positive for below
            finally:
                held.end(channel.run)
            until(lambda: not _runs_as_named(channel, layout, pid, start))
            assert not _there(channel, layout, held.pidfile)
        finally:
            channel.close()


def a_stop_ends_a_live_stream(runtime, spec):
    """A stop ends a stream's program, as it ends every exec in the workspace: its reader sees
    the end, and the process its pidfile named is gone once the workspace runs again."""
    with made(runtime, spec(22)) as name:
        layout = runtime.layout(name)
        channel = runtime.channel(name)
        stream = runtime.stream(name, layout.tool("cat"), rt.transfer_pidfile(layout))
        try:
            stream.ready(tier_guard())
            pid, start = _named(channel, layout, stream.pidfile)
            assert _runs_as_named(channel, layout, pid, start)  # the positive for below
            # The stop kills this channel's shell without waiting for it to end, so a request
            # made of it afterwards may still reach it and fail as broken: one opened after.
            channel.close()
            runtime.stop(name)
            assert _read_until_end(stream) == b""
            runtime.start(name)
            channel = runtime.channel(name)
            until(lambda: not _runs_as_named(channel, layout, pid, start))
        finally:
            stream.end(channel.run)
            channel.close()


def _streamed(runtime, name: str, argv: list[str]) -> bytes:
    """Everything ``argv`` writes, run as a stream with its input closed, which ends with 0."""
    layout = runtime.layout(name)
    channel = runtime.channel(name)
    try:
        stream = runtime.stream(name, argv, rt.transfer_pidfile(layout))
        with stream.ending(channel.run):
            stream.ready(tier_guard())
            stream.close_input()
            out = _read_until_end(stream)
            assert stream.wait(tier_guard()) == 0, stream.said
    finally:
        channel.close()
    return out


def _read_whole(data: bytes) -> zipfile.ZipFile:
    """The zip ``data``, once both ``unzip -t`` and Python's zipfile have read every entry of it
    and found each one whole."""
    with tempfile.NamedTemporaryFile(suffix=".zip") as kept:
        kept.write(data)
        kept.flush()
        unzip = shutil.which("unzip", path="/usr/bin:/bin")
        assert unzip, "unzip is not installed"
        tested = subprocess.run(
            [unzip, "-tq", kept.name], capture_output=True, timeout=tier_guard()
        )
        assert tested.returncode == 0, tested.stdout + tested.stderr
    archive = zipfile.ZipFile(io.BytesIO(data))
    assert archive.testzip() is None
    return archive


def _extra_ids(info: zipfile.ZipInfo) -> set[int]:
    ids, at = set(), 0
    while at + 4 <= len(info.extra):
        header, size = struct.unpack_from("<HH", info.extra, at)
        ids.add(header)
        at += 4 + size
    return ids


# A folder of what a zip must keep: a file in a subfolder, a link out of it, a hard link, and
# names a shell, a wildcard or an option reader would take for something else.
PLANTED_FOLDER = (
    "mkdir -p d/sub && printf hello > d/a.txt && printf deep > d/sub/b.txt && "
    "ln -s ../claude d/l && ln d/a.txt d/hard && printf x > 'd/[ab].txt' && printf y > d/-dash"
)


def a_folder_streams_out_as_a_zip_with_links_kept_and_the_top_without_its_hidden_folders(
    runtime, spec
):
    """A folder's zip (``files.zip_argv``), streamed through the workspace's bsdtar, is whole on
    a pipe, by ``unzip -t`` and Python's zipfile: its entries named under the folder's own name,
    files deflated behind data descriptors, as the size is not known before them, and no Zip64
    record in so small an archive; a link stored as a link, its target as text and never
    followed; both names of a hard link with the bytes; names taken as they are. Entries chosen
    of a folder are zipped as themselves. The top's zip
    holds what is there but the layout's hidden folders, which are there."""
    with made(runtime, spec(23)) as name:
        layout = runtime.layout(name)
        assert layout.bsdtar, "bsdtar is not installed"
        planted = runtime.exec(name, _sh(layout, PLANTED_FOLDER), cwd=layout.work)
        assert planted.code == 0, planted
        data = _streamed(runtime, name, files.zip_argv(layout, f"{rt.WORK}/d"))
        archive = _read_whole(data)
        names = {"d/", "d/sub/", "d/a.txt", "d/sub/b.txt", "d/l", "d/hard", "d/[ab].txt", "d/-dash"}
        assert set(archive.namelist()) == names
        contents = {"a.txt": b"hello", "hard": b"hello", "sub/b.txt": b"deep", "[ab].txt": b"x"}
        for entry, content in {**contents, "-dash": b"y"}.items():
            info = archive.getinfo(f"d/{entry}")
            assert archive.read(info) == content, entry
            assert info.compress_type == zipfile.ZIP_DEFLATED and info.flag_bits & 0x8, entry
        link = archive.getinfo("d/l")
        assert stat.S_ISLNK(link.external_attr >> 16) and archive.read(link) == b"../claude"
        assert not any(0x0001 in _extra_ids(info) for info in archive.infolist())
        assert b"PK\x06\x06" not in data  # no Zip64 end record

        # Chosen entries of it: themselves, with no folder around them.
        some = files.zip_argv(layout, f"{rt.WORK}/d", ["sub", "l", "-dash"])
        chosen = _read_whole(_streamed(runtime, name, some))
        assert set(chosen.namelist()) == {"sub/", "sub/b.txt", "l", "-dash"}
        assert stat.S_ISLNK(chosen.getinfo("l").external_attr >> 16)

        hidden = runtime.exec(name, _sh(layout, "mkdir -p containers/x && echo n > notes.txt"),
                              cwd=layout.volume)  # fmt: skip
        assert hidden.code == 0, hidden
        for folder in (rt.CONFIG, rt.HOME, rt.CONTAINERS):  # the positives for the absences below
            there = runtime.exec(name, _sh(layout, f"test -d {layout.volume}/{folder}"))
            assert there.code == 0, folder
        top = _read_whole(_streamed(runtime, name, files.zip_argv(layout, ""))).namelist()
        assert "notes.txt" in top and "work/d/a.txt" in top and "work/d/l" in top
        assert not [n for n in top if n.split("/")[0] in layout.hidden], top


def the_resolver_refuses_escapes_and_hidden_folders_and_a_file_opens_only_by_its_ending(
    runtime, spec
):
    """The one resolver (``files.RESOLVE``), run through the channel on the runtime's own
    programs: a link that stays in the work folder resolves to its target; ``..`` into a hidden
    folder, a path in one, and links out to one and to the root are refused; a path whose last
    part, or a part before it, is missing is not found, however its ``realpath`` treats each. A
    file opened (``files.OPEN``) is sent whole by the ending of its name, and refused by another,
    as one is whose path leads elsewhere than when it was judged."""
    with made(runtime, spec(24)) as name:
        layout = runtime.layout(name)
        plant = (
            "mkdir src && ln -s ../claude out && ln -s / up && ln -s src in && "
            "printf '\\211PNG' > photo.PNG"
        )
        planted = runtime.exec(name, _sh(layout, plant), cwd=layout.work)
        assert planted.code == 0, planted
        photo = f"{rt.WORK}/photo.PNG"
        assert _streamed(runtime, name, files.open_argv(layout, photo, ".PNG")) == b"\x89PNG"
        channel = runtime.channel(name)
        try:
            inside = channel.run(files.kind_argv(layout, f"{rt.WORK}/in"))
            assert inside.code == 0, inside
            kind = files.parse_kind(inside.out)
            assert (kind.kind, kind.path) == ("folder", f"{kind.volume}/{rt.WORK}/src")
            for path in (f"{rt.WORK}/../{rt.CONFIG}", f"{rt.CONFIG}/x", "work/out", "work/up"):
                assert channel.run(files.kind_argv(layout, path)).code == files.REFUSED, path
            for path in (f"{rt.WORK}/nothing", f"{rt.WORK}/nothing/x"):
                assert channel.run(files.kind_argv(layout, path)).code == files.NOT_FOUND, path
            assert channel.run(files.open_argv(layout, photo, ".jpg")).code == files.REFUSED
        finally:
            channel.close()


CASES = [
    a_workspace_that_is_made_exists_runs_and_is_labelled,
    removing_what_is_not_there_is_nothing,
    an_exec_gets_its_input_and_answers_its_streams_and_code,
    a_channel_runs_in_the_workspace,
    a_tmux_server_started_through_a_channel_outlives_it_and_not_a_stop,
    a_workspaces_files_outlive_a_stop,
    ending_dockers_daemons_where_none_runs_succeeds,
    a_stop_ends_a_channels_request_in_flight,
    a_whole_process_group_is_ended_by_kill_group_of,
    a_persons_workspaces_share_one_credentials_file_written_in_place,
    a_sign_in_container_has_the_persons_file_and_is_no_workspace,
    a_persons_workspaces_share_one_git_directory_written_by_rename,
    a_git_file_is_a_name_in_the_directory_and_nothing_else,
    an_exec_that_outlasts_its_timeout_fails,
    the_timeout_tool_ends_a_program_that_outlasts_it_and_one_that_ignores_term,
    an_exec_runs_in_the_folder_it_is_given,
    a_discarded_workspace_keeps_its_volume_and_is_made_again_on_it,
    a_volume_left_for_one_person_is_not_adopted_for_another,
    a_volume_of_another_install_is_not_adopted_by_the_same_person,
    collecting_images_never_takes_the_one_a_container_is_made_from,
    discarding_what_is_not_there_is_nothing,
    an_exec_that_prints_a_great_deal_keeps_only_the_tail_it_is_asked_to,
    removing_a_build_that_is_not_there_is_nothing,
    a_build_that_is_there_is_listed_and_goes_with_or_without_its_image,
    a_builder_and_an_image_are_removed_in_one_call_when_asked,
    a_next_image_and_the_built_one_are_listed_apart_and_removed_apart,
    promoting_moves_the_next_image_to_the_built_name_and_again_is_nothing,
    has_volume_follows_the_volume_and_not_the_container,
    ending_a_canary_that_is_not_there_is_nothing,
    a_terminal_runs_a_shell_on_its_pty_as_the_user_and_writes_its_pidfile,
    port_argv_carries_bytes_both_ways,
    a_stream_passes_bytes_both_ways_as_they_come_and_its_process_ends_with_it,
    a_stop_ends_a_live_stream,
    a_folder_streams_out_as_a_zip_with_links_kept_and_the_top_without_its_hidden_folders,
    the_resolver_refuses_escapes_and_hidden_folders_and_a_file_opens_only_by_its_ending,
]
# The cases that run the canary's program in the runtime's own image, which therefore needs
# python3, as the default workspace image has it.
CANARY_CASES = [
    a_good_candidate_passes_the_canary,
    a_broken_candidate_names_the_checks_it_fails_with_their_reports,
]
