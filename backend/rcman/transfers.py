"""The downloads, files being opened, uploads and deletes under way: each a stream (runtime.py
``Runtime.stream``) in a *place*, a workspace or the shared space, let through by admission, and
ended in it however it ends.

**A place** (``Place``) is where files are reached: its container and layout, and how what is in it
is asked and ended. A workspace's goes through the workspace's channel; the shared space's
(shared.py) does not, as everyone asks it at once.

**Admission.** A transfer is let through while its person has fewer than
``TRANSFERS_PER_PERSON`` under way and everyone fewer than ``TRANSFERS_IN_ALL``
(``transfers_busy`` otherwise); its place is given back in its own ``finally``.

**Threads.** Every blocking read and write of a stream runs in a thread bounded by
``TRANSFER_THREADS``, a limiter of its own, so that transfers never hold the threads every other
request needs; it bounds threads, not transfers.

**Starting and ending.** A workspace's stream is started under the workspace's lock, once it is
still ready (``Workspaces._still_ready``), and is let go of once its launcher has written its
pidfile, so a Stop waits for a start, never for a transfer. A Stop, a Pause, a rebuild and a
deletion end every transfer of the workspace first (``end_all``), with the code a transfer under
way then answers.

**Selections.** Several entries download by a navigation, which carries no body: what was chosen is
looked at first and held under an id (``Selections``), which the download then names.
"""

from __future__ import annotations

import contextlib
import logging
import secrets
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass

import anyio

from rcman.channel import OPEN_TIMEOUT, Result
from rcman.forward import _after
from rcman.problems import Problem
from rcman.runtime import Layout, RuntimeFailed, Stream, StreamFailed, transfer_pidfile
from rcman.workspaces import Workspace, Workspaces

log = logging.getLogger("rcman.transfers")
log.setLevel(logging.INFO)

# How many transfers may be under way at once: one person's, and everyone's.
TRANSFERS_PER_PERSON = 4
TRANSFERS_IN_ALL = 16
# How long a transfer waits for a byte, from the workspace or from the browser, before it is
# ended (``transfer_idle``).
TRANSFER_IDLE_SECONDS = 60.0
# The threads the streams' reads and writes may hold at once.
TRANSFER_THREADS = anyio.CapacityLimiter(TRANSFERS_IN_ALL)
# How much of a stream is read at once.
CHUNK_BYTES = 64 * 1024
# How long what was chosen to download is held, and how many of each person's: the oldest goes
# for a newer one.
SELECTION_SECONDS = 600.0
SELECTIONS_PER_PERSON = 8


async def in_thread(call: Callable, *args):
    """``call(*args)`` in a thread of the transfers' own (TRANSFER_THREADS)."""
    return await anyio.to_thread.run_sync(call, *args, limiter=TRANSFER_THREADS)


@dataclass(frozen=True)
class Place:
    """Where files are reached, for one request."""

    id: int  # the workspace's, and SHARED for the shared space
    name: str  # as the audit trail and the journal name it
    container: str
    layout: Layout
    # Runs a short script that changes nothing, and what ends a stream.
    ask: Callable[[list[str]], Result]
    end: Callable[[list[str]], Result]
    # Held while a stream is started, and refuses one that may not be.
    holding: Callable[[], contextlib.AbstractContextManager]
    # The problem to answer where the place did not answer, given the code that says so of one
    # that is there.
    lost: Callable[[str], Problem]


SHARED = 0  # no workspace's id, as those begin at 1


def of_workspace(service: Workspaces, workspace: Workspace) -> Place:
    """The workspace's files, found ready already."""

    @contextlib.contextmanager
    def ready():
        with service.lock(workspace.id):
            service._still_ready(workspace.id)
            yield

    run = service.run_in(workspace)
    layout = service.layout_of(workspace)
    return Place(
        workspace.id, workspace.name, workspace.container, layout, run, run, ready, Problem
    )


class Admission:
    """How many of a kind may be under way at once: one person's, and everyone's."""

    def __init__(self, per_person: int, in_all: int, code: str):
        self._per_person, self._in_all, self._code = per_person, in_all, code
        self._lock = threading.Lock()
        self._persons: dict[int, int] = {}
        self._all = 0

    def _refuse_full(self, person: int) -> None:
        if self._persons.get(person, 0) >= self._per_person or self._all >= self._in_all:
            raise Problem(self._code)

    def room(self, person: int) -> None:
        """The refusal where one of ``person``'s would not be let through now; nothing is
        taken."""
        with self._lock:
            self._refuse_full(person)

    @contextlib.contextmanager
    def admit(self, person: int):
        """A place for one of ``person``'s while the block runs; the refusal where there is
        none."""
        with self._lock:
            self._refuse_full(person)
            self._persons[person] = self._persons.get(person, 0) + 1
            self._all += 1
        try:
            yield
        finally:
            with self._lock:
                self._all -= 1
                left = self._persons[person] - 1
                if left:
                    self._persons[person] = left
                else:
                    del self._persons[person]


class Transfers(Admission):
    def __init__(self, service: Workspaces):
        super().__init__(TRANSFERS_PER_PERSON, TRANSFERS_IN_ALL, "transfers_busy")
        self.runtime = service.runtime
        # Each stream under way, with its place and the files its end removes.
        self._live: dict[Stream, tuple[Place, tuple[str, ...]]] = {}
        # The code each stream that end_all ended answers.
        self._ended: dict[Stream, str] = {}
        _after(service, "on_stopping", lambda w: self.end_all(w, "workspace_stopped"))
        _after(service, "on_pausing", lambda w: self.end_all(w, "workspace_paused"))
        _after(service, "on_rebuilding", lambda w: self.end_all(w, "workspace_rebuilding"))
        _after(service, "on_removing", lambda w: self.end_all(w, "workspace_not_found"))

    def start(self, place: Place, argv: list[str], *temporary: str) -> Stream:
        """``argv`` started as a stream in the place, once its pidfile is written, the files
        ``temporary`` (paths in it) removed by its end; ``transfer_failed``, or what the place
        says of itself (``Place.lost``), where it did not start."""
        with place.holding():
            pidfile = transfer_pidfile(place.layout)
            try:
                stream = self.runtime.stream(place.container, argv, pidfile)
            except RuntimeFailed as failed:
                log.warning("a transfer in %s did not start: %s", place.name, failed)
                raise place.lost("transfer_failed") from None
            with self._lock:
                self._live[stream] = (place, temporary)
            try:
                stream.ready(OPEN_TIMEOUT)
            except StreamFailed:
                log.warning("a transfer in %s did not start: %s", place.name, stream.said)
                self.end(place, stream)
                raise place.lost("transfer_failed") from None
        return stream

    def end(self, place: Place, stream: Stream) -> None:
        """End the stream in its place (``Stream.end``), with the files it leaves."""
        with self._lock:
            _, temporary = self._live.pop(stream, (None, ()))
        stream.end(place.end, *temporary)

    def ended_code(self, stream: Stream) -> str | None:
        """The code ``end_all`` ended the stream with, if it did."""
        with self._lock:
            return self._ended.get(stream)

    def forget(self, stream: Stream) -> None:
        with self._lock:
            self._ended.pop(stream, None)

    def end_all(self, workspace: Workspace, code: str) -> None:
        """End every transfer of the workspace, each to answer ``code``."""
        with self._lock:
            mine = [(s, place) for s, (place, _) in self._live.items() if place.id == workspace.id]
            for stream, _ in mine:
                self._ended[stream] = code
        for stream, place in mine:
            log.info("a transfer in %s was ended: %s", workspace.name, code)
            self.end(place, stream)


@dataclass(frozen=True)
class Selection:
    """Entries chosen of one folder, to download as one zip."""

    place: int  # the place's id
    path: str
    names: tuple[str, ...]
    until: float  # by the clock of the Selections that holds it


class Selections:
    """What people chose to download, each under an id of its own, which works for that person
    and that place, again and again, for SELECTION_SECONDS; held in memory only."""

    def __init__(self, clock: Callable[[], float] = time.monotonic):
        self._clock = clock
        self._lock = threading.Lock()
        self._held: dict[int, dict[str, Selection]] = {}  # each person's, the oldest first

    def keep(self, person: int, place: Place, path: str, names: tuple[str, ...]) -> str:
        """Hold the selection, and answer its id."""
        made = secrets.token_urlsafe(16)
        with self._lock:
            now = self._clock()
            held = {i: s for i, s in self._held.get(person, {}).items() if s.until > now}
            held[made] = Selection(place.id, path, names, now + SELECTION_SECONDS)
            while len(held) > SELECTIONS_PER_PERSON:
                del held[next(iter(held))]
            self._held[person] = held
        return made

    def find(self, person: int, place: Place, selection: str) -> Selection:
        """The person's selection of the place by its id; ``selection_gone`` where none is held."""
        with self._lock:
            found = self._held.get(person, {}).get(selection)
            if found is None or found.place != place.id or found.until <= self._clock():
                raise Problem("selection_gone")
            return found
