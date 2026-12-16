"""The passes over the shared space: the process of the container rcman keeps on the shared volume
(backend/rcman/runtime.py ``start_shared``). Each pass opens what is there to everyone and gives
it to the container's root, so that nothing there belongs to a person.

``python -m helpers.shared_space <top>`` makes a pass, waits, and makes another, until it is
killed; ``--once`` makes one and ends.

A folder becomes 0777 with a default ACL of the same, so that what is made in it is open to
everyone whatever its maker's umask; a file 0666, or 0777 where anyone could run it; set-id and
sticky bits go, and so does a file's or folder's own ACL. Nothing else is touched: a link, a
socket, a FIFO or a device stays as it is.

People change the tree while it is walked, and may mean harm by it. Each folder is opened from
its parent's descriptor and never through a link, so a link swapped in leads nowhere; an entry is
looked at before it is opened, and a file again once it is open, so that a FIFO's writer is not
let go. An entry that cannot be opened or changed is passed over, and the next pass tries it
again.

Python standard library only.
"""

from __future__ import annotations

import argparse
import contextlib
import os
import stat
import struct
import sys
import time

# How long to wait between passes, in seconds; after a pass that took long, this many times as
# long as it took, so that a huge tree is not walked all the time.
PACE_SECONDS = 10
REST_TIMES = 10
# How many folders deep a pass goes. Each is held open while what is below it is walked, by two
# descriptors, its own and the one its names are read through, so a tree made deep on purpose
# would otherwise use up the process's descriptors.
MAX_DEPTH = 200

FOLDER_MODE = 0o777
FILE_MODE = 0o666
PROGRAM_MODE = 0o777

ACCESS_ACL = "system.posix_acl_access"
DEFAULT_ACL = "system.posix_acl_default"
# rwx for the owner, the group and others, as the kernel takes an ACL: a version, then a tag,
# permissions and an id (none, for these three) each.
_OWNER, _GROUP, _OTHERS, _NO_ID = 0x01, 0x04, 0x20, 0xFFFFFFFF
OPEN_TO_ALL = struct.pack("<I", 2) + b"".join(
    struct.pack("<HHI", tag, 7, _NO_ID) for tag in (_OWNER, _GROUP, _OTHERS)
)


def _acl(of: int | str, name: str) -> bytes | None:
    """The ACL ``name`` of a descriptor, or of a path whose last part is not followed; None where
    there is none, or the filesystem has none."""
    try:
        if isinstance(of, int):
            return os.getxattr(of, name)
        return os.getxattr(of, name, follow_symlinks=False)
    except OSError:
        return None


def _wanted_mode(found: os.stat_result) -> int:
    if stat.S_ISDIR(found.st_mode):
        return FOLDER_MODE
    return PROGRAM_MODE if found.st_mode & 0o111 else FILE_MODE


def _is_open(found: os.stat_result, acl: bytes | None) -> bool:
    owned = (found.st_uid, found.st_gid) == (os.geteuid(), os.getegid())
    return owned and stat.S_IMODE(found.st_mode) == _wanted_mode(found) and acl is None


def _open_up(fd: int) -> None:
    """Give the open file or folder to this process's user and everyone the use of it."""
    found = os.fstat(fd)
    if _is_open(found, _acl(fd, ACCESS_ACL)):
        return
    os.fchown(fd, os.geteuid(), os.getegid())
    with contextlib.suppress(OSError):  # none there, or none on this filesystem
        os.removexattr(fd, ACCESS_ACL)
    os.fchmod(fd, _wanted_mode(found))


def _file(folder: int, name: str, found: os.stat_result) -> None:
    # The entry itself, through the folder's descriptor: there is no such call that takes one.
    if _is_open(found, _acl(f"/proc/self/fd/{folder}/{name}", ACCESS_ACL)):
        return
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=folder)
    try:
        if stat.S_ISREG(os.fstat(fd).st_mode):  # swapped for something else meanwhile, if not
            _open_up(fd)
    finally:
        os.close(fd)


def _folder(name: str, parent: int | None, depth: int) -> None:
    fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=parent)
    try:
        with contextlib.suppress(OSError):
            _open_up(fd)
        with contextlib.suppress(OSError):  # a filesystem without ACLs
            if _acl(fd, DEFAULT_ACL) != OPEN_TO_ALL:
                os.setxattr(fd, DEFAULT_ACL, OPEN_TO_ALL)
        with os.scandir(fd) as entries:  # as they come: a folder may hold more than fits in memory
            for entry in entries:
                with contextlib.suppress(OSError):  # gone, or not to be opened: the next pass's
                    found = os.stat(entry.name, dir_fd=fd, follow_symlinks=False)
                    if stat.S_ISDIR(found.st_mode) and depth < MAX_DEPTH:
                        _folder(entry.name, fd, depth + 1)
                    elif stat.S_ISREG(found.st_mode):
                        _file(fd, entry.name, found)
    finally:
        os.close(fd)


def repair(top: str) -> None:
    """One pass over ``top`` and what is below it."""
    with contextlib.suppress(OSError):
        _folder(top, None, 0)


def main(argv: list[str]) -> int:
    parser = argparse.ArgumentParser(prog="python -m helpers.shared_space")
    parser.add_argument("top", help="the folder to open to everyone, with what is below it")
    parser.add_argument("--once", action="store_true", help="make one pass and end")
    asked = parser.parse_args(argv)
    while True:
        started = time.monotonic()
        repair(asked.top)
        if asked.once:
            return 0
        time.sleep(max(PACE_SECONDS, REST_TIMES * (time.monotonic() - started)))


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
