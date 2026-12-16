"""The passes over the shared space (helpers/shared_space.py), on a folder of the test's own. What
they do across people's uid ranges is tests/container/test_shared_in_podman.py's."""

import stat

from helpers import shared_space


def test_a_pass_opens_what_was_put_there_with_its_modes_kept(tmp_path):
    folder, file = tmp_path / "private", tmp_path / "private" / "file"
    folder.mkdir(mode=0o700)
    file.write_text("kept")
    file.chmod(0o600)
    assert shared_space.main([str(tmp_path), "--once"]) == 0
    assert [stat.S_IMODE(p.stat().st_mode) for p in (folder, file)] == [0o777, 0o666]
    assert file.read_text() == "kept"
