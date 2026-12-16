"""The shared space (backend/rcman/runtime.py ``start_shared``, helpers/shared_space.py) against
real rootless Podman, on the tests' engine: two people's workspaces, in uid ranges of their own
and one of them as a user who is not root, with what one of them leaves in /shared reached by the
other and by the shared space's own container. The slice that container runs in is not here: the
engine has none."""

from rcman import files
from rcman import runtime as rt

from tests.container.test_nest_in_podman import USER, USER_ID, ok

ONE = rt.Spec(rt.container_name(801), slot=1, workspace=801, person=801)
OTHER = rt.Spec(rt.container_name(802), slot=2, workspace=802, person=802, user=USER,
                uid=USER_ID, gid=USER_ID)  # fmt: skip


def test_what_one_person_puts_in_the_shared_space_another_changes_and_deletes(podman):
    def sh(name: str, script: str) -> rt.Result:
        return podman.exec(name, ["sh", "-c", script])

    def one_pass() -> None:
        ok(podman.exec(rt.SHARED_NAME, ["python3", "-m", *rt.SHARED_PASS, "--once"]))

    try:
        podman.create(ONE)
        podman.create(OTHER)
        podman.start_shared()
        podman.start_shared()  # on the same volume, as each start of rcman makes it again
        one_pass()
        # The container's own passes take no part from here on: every pass is the test's.
        ok(sh(rt.SHARED_NAME, f'kill -STOP "$({rt.TOOLS_MOUNT}/bin/busybox pidof python3)"'))

        # What is made there is everyone's at once, whatever the maker's umask.
        ok(sh(ONE.name, "umask 022; mkdir /shared/made && echo one > /shared/made/file"))
        changed = sh(OTHER.name, "echo other >> /shared/made/file && cat /shared/made/file")
        assert ok(changed).split() == ["one", "other"]
        ok(sh(OTHER.name, "rm -r /shared/made"))

        # What is copied in with its modes kept is everyone's after a pass, and nobody's to run.
        private = "umask 077; mkdir {0} && echo secret > {0}/file"
        kept = f"{podman.layout(ONE.name).work}/kept"
        ok(sh(ONE.name, private.format(kept) + f" && cp -a {kept} /shared/"))
        ok(sh(ONE.name, "git init -q /shared/repository && git -C /shared/repository status"))
        assert sh(OTHER.name, "cat /shared/kept/file").code != 0
        one_pass()
        changed = sh(OTHER.name, "echo other >> /shared/kept/file && cat /shared/kept/file")
        assert ok(changed).split() == ["secret", "other"]
        ok(sh(OTHER.name, "rm -r /shared/kept"))
        refused = sh(ONE.name, "git -C /shared/repository status")
        assert refused.code != 0 and b"dubious ownership" in refused.err, refused

        # The shared space's own container deletes what no pass has opened yet.
        ok(sh(ONE.name, private.format("/shared/private") + " && chmod 700 /shared/private"))
        layout = podman.layout(rt.SHARED_NAME)
        delete = files.delete_argv(layout, "", ["private"])
        ok(podman.exec(rt.SHARED_NAME, delete, stdin=b"go\n"))
        ok(sh(ONE.name, "[ ! -e /shared/private ]"))
    finally:
        for made in (ONE, OTHER):
            podman.remove(made.name)
            podman.remove_account(made.person)
        podman.remove(rt.SHARED_NAME)
