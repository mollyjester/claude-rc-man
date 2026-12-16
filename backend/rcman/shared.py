"""The shared space's own container (runtime.py ``start_shared``), kept running while rcman does,
and its files, reached through it.

``SharedSpace.ensure`` is asked by the restore, and by the workspaces' periodic look, so that one
that went away is made again; it returns at once, as making the container may copy the image. The
first one of a process always makes the container again, on the files that are there, so that it
runs what this release of rcman ships. Workspaces need none of it: they bind the files themselves.

``SharedSpace.place`` is its files for one request (transfers.py ``Place``). What is asked of them
is an exec of its own, ended in the container after SHARED_READ_SECONDS, and not a request of a
channel, which answers one at a time: one person's huge folder would hold up everyone.

Python standard library and the backend only.
"""

from __future__ import annotations

import contextlib
import logging
import threading

from rcman.channel import Result
from rcman.problems import Problem
from rcman.runtime import (
    SHARED_NAME,
    TIMED_OUT,
    Runtime,
    RuntimeFailed,
    RuntimeUnavailable,
)
from rcman.transfers import SHARED, Admission, Place
from rcman.workspaces import CLOSE_WITHIN_SECONDS

log = logging.getLogger("rcman.shared")
log.setLevel(logging.INFO)

# How many listings and checks may be asked of the space at once, one person's and everyone's
# (``files_busy``), apart from the transfers; how long each may take before it is killed there
# (``files_timeout``), and how much longer its answer is waited for here.
SHARED_READS_PER_PERSON = 3
SHARED_READS_IN_ALL = 12
SHARED_READ_SECONDS = 20
SHARED_READ_MARGIN_SECONDS = 10


class SharedSpace:
    def __init__(self, runtime: Runtime):
        self.runtime = runtime
        self._reads = Admission(SHARED_READS_PER_PERSON, SHARED_READS_IN_ALL, "files_busy")
        self._changed = threading.Condition()
        # The rest is under _changed. The thread that looks after the container, while it does.
        self._thread: threading.Thread | None = None
        self._made = False  # this process made the container that is there
        self._failing = False  # the last try failed, and was said so
        self._closing = False

    @property
    def ready(self) -> bool:
        """Whether the container was made, and was running when it was last looked at."""
        with self._changed:
            return self._made

    @property
    def failing(self) -> bool:
        """Whether the last try to make it, or to look at it, failed, though another may be under
        way."""
        with self._changed:
            return self._failing

    def ensure(self) -> None:
        """Have the container made where it does not run, in a thread of its own, unless one is at
        it already or rcman is closing."""
        with self._changed:
            if self._closing or self._thread is not None:
                return
            self._thread = threading.Thread(target=self._look_after, daemon=True)
            try:
                self._thread.start()
            except BaseException:
                self._thread = None
                raise

    def _look_after(self) -> None:
        """``ensure``'s thread. The first failure is logged as a warning, and the ones after it,
        until the container is made or found running, only for debugging."""
        try:
            running = self.ready and self._running()
            with self._changed:
                self._made = running
                if running:
                    self._failing = False
                    return
            self.runtime.start_shared()
            with self._changed:
                self._made, self._failing = True, False
        except Exception as failed:  # noqa: BLE001 - the next look tries again
            with self._changed:
                again, self._failing = self._failing, True
            level = logging.DEBUG if again else logging.WARNING
            log.log(level, "the shared space could not be started or looked at: %s", failed)
        finally:
            with self._changed:
                self._thread = None
                self._changed.notify_all()

    def _running(self) -> bool:
        return self.runtime.exists(SHARED_NAME) and self.runtime.running(SHARED_NAME)

    # --- its files ------------------------------------------------------------------

    def place(self, person: int) -> Place:
        """The space's files, as ``person`` asks for them. While the container is made it is
        ``shared_starting``, and once making it failed ``files_unreachable``, though another try
        may be under way."""
        if not self.ready:
            raise self._starting()
        return Place(
            id=SHARED,
            name="shared",
            container=SHARED_NAME,
            layout=self.runtime.layout(SHARED_NAME),
            ask=lambda argv: self._read(person, argv),
            end=lambda argv: self.runtime.exec(SHARED_NAME, argv),
            holding=contextlib.nullcontext,
            lost=self._lost,
        )

    def _starting(self) -> Problem:
        self.ensure()
        return Problem("files_unreachable" if self.failing else "shared_starting")

    def _lost(self, code: str) -> Problem:
        """Why the space did not answer: ``code`` where its container runs; else it is being made
        again, as ``ready`` is a look that may be out of date."""
        try:
            if self._running():
                return Problem(code)
        except RuntimeFailed, RuntimeUnavailable:
            return Problem("files_unreachable")
        return self._starting()

    def _read(self, person: int, argv: list[str]) -> Result:
        limit = [*self.runtime.layout(SHARED_NAME).tool("timeout"), "-s", "KILL"]
        command = [*limit, str(SHARED_READ_SECONDS), *argv]
        wait = SHARED_READ_SECONDS + SHARED_READ_MARGIN_SECONDS
        with self._reads.admit(person):
            result = self.runtime.exec(SHARED_NAME, command, timeout=wait, again=True)
        if result.code in TIMED_OUT:
            raise Problem("files_timeout")
        return result

    # --- rcman's shutdown -----------------------------------------------------------

    def stop(self) -> None:
        """Start nothing more; ``close`` waits for what is under way."""
        with self._changed:
            self._closing = True

    def close(self) -> None:
        """Start nothing more, and wait for the thread, CLOSE_WITHIN_SECONDS at most. What has not
        ended by then is said in the journal; the next start makes the container again."""
        self.stop()
        with self._changed:
            if not self._changed.wait_for(lambda: self._thread is None, CLOSE_WITHIN_SECONDS):
                log.warning("rcman closes while the shared space is being started")
