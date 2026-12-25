"""A workspace's files, under ``/api/workspaces/{workspace}/files``: a folder listed, or the one
a file is in, a download checked, a file or a folder downloaded (a folder as a zip), a file
opened in the page, entries chosen of a folder downloaded as one zip or deleted, and a file
uploaded into a folder. The shared space's routes (routers/shared.py) are the same functions over
another place (transfers.py ``Place``). Every path is resolved in the place by files.py's one
resolver before anything else, and a transfer is streamed through it (transfers.py), never held
whole here.

A download, an upload and a delete are each recorded once, as they are let through, before their
first byte or before anything is deleted (``scope="function"``): the row says it was let through,
or why it was refused, not that every byte arrived or that everything went. A file opened in the
page is not recorded, which what that route can send bounds (``opened``).
"""

from __future__ import annotations

import json
import logging
import time
from typing import Annotated
from urllib.parse import quote

import anyio
from fastapi import APIRouter, Depends, Path, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field
from starlette.requests import ClientDisconnect

from helpers import rules
from rcman import files
from rcman.audit import Record, Recorder
from rcman.channel import ChannelBroken, ChannelTimeout, Result
from rcman.identity import Identity, current_user
from rcman.problems import MESSAGES, Problem, ruled
from rcman.runtime import (
    TIMED_OUT,
    RuntimeFailed,
    RuntimeUnavailable,
    Stream,
    StreamFailed,
    TransferIdle,
)
from rcman.transfers import (
    CHUNK_BYTES,
    TRANSFER_IDLE_SECONDS,
    Place,
    Transfers,
    in_thread,
    of_workspace,
)

log = logging.getLogger("rcman.transfers")

router = APIRouter(prefix="/api/workspaces/{workspace}/files", tags=["files"])

WorkspaceId = Annotated[int, Path(ge=1, description="The workspace's id.")]
_PATH = ruled(rules.FILES_PATH.or_empty(), max_length=rules.MAX_FILES_PATH_LENGTH)
_NAME = ruled(rules.FILE_NAME, max_length=rules.MAX_FILE_NAME_LENGTH)
FilesPath = Annotated[
    _PATH, Query(description="The path in these files, from their top; empty for the top.")
]
ListedPath = Annotated[
    ruled(rules.FILES_LINK_PATH.or_empty(), max_length=rules.MAX_FILES_PATH_LENGTH),
    Query(
        description="The path of a folder or a file in these files, from their top or in full, "
        "as programs there see it; empty for the top."
    ),
]
FileName = Annotated[_NAME, Query(description="The file's name in the folder.")]
Overwrite = Annotated[
    bool, Query(description="Replace a file of that name, which is refused without it.")
]
SelectionId = Annotated[
    str | None,
    Query(max_length=64, description="What was chosen, by the id its check answered."),
]


class Chosen(BaseModel):
    """Entries chosen of one folder."""

    path: _PATH = Field(description="The folder, from the top of these files; empty for the top.")
    names: list[_NAME] = Field(
        min_length=1, max_length=files.LISTING_CAP, description="The entries' names in it."
    )

    def once(self) -> tuple[str, ...]:
        """The names, each once, in their order."""
        return tuple(dict.fromkeys(self.names))


# How long each program of a folder's scan, find and du, may take in the workspace before it is
# killed there, and how much longer the scan's answer is waited for here.
SCAN_SECONDS = 60
SCAN_MARGIN_SECONDS = 15
# How long a delete may take in all; what it has not deleted by then is ``delete_unfinished``.
DELETE_SECONDS = 600.0
# How long an upload whose program has ended is waited for, to say why it ended.
ENDED_SECONDS = 5
# How many of the names chosen an audit row holds; the rest are counted.
AUDITED_NAMES = 20
# What the workspace cannot be reached through just now.
_UNREACHABLE = (RuntimeFailed, RuntimeUnavailable, ChannelBroken, ChannelTimeout)
# The problem each of the scripts' refusals is answered with.
REFUSALS = {
    files.REFUSED: "file_path_refused",
    files.NOT_FOUND: "file_not_found",
    files.NOT_A_FOLDER: "not_a_folder",
    files.EXISTS: "file_exists",
    files.TAKEN: "file_name_taken_by_folder",
    files.NOT_A_FILE: "not_a_file",
    files.KEPT: "file_kept",
}


def disposition(name: str) -> str:
    """``Content-Disposition`` for a download saved as ``name``: as it is where it is plain
    ASCII, with its UTF-8 spelling beside an ASCII stand-in otherwise."""
    if name.isascii() and name.isprintable() and not any(c in name for c in '"\\'):
        return f'attachment; filename="{name}"'
    plain = "".join(c if c.isascii() and c.isprintable() and c not in '"\\' else "_" for c in name)
    return f"attachment; filename=\"{plain}\"; filename*=UTF-8''{quote(name, safe='')}"


class TransferCut(Exception):
    """A download that cannot end whole: its answer is left unfinished, which the browser takes
    for a failed download, never for a whole one."""


class TransferResponse(StreamingResponse):
    """A streamed answer whose body is always closed, which ends its stream in the workspace,
    also when the browser goes away: Starlette leaves an async body it stopped reading open. A
    body cut (TransferCut) leaves the answer unfinished, which the server closes."""

    async def stream_response(self, send) -> None:
        try:
            await super().stream_response(send)
        except TransferCut:
            pass
        finally:
            await self.body_iterator.aclose()


# --- what a place answers ----------------------------------------------------------------


def _at(place: Place, path: str, name: str = "") -> str:
    """What an audit row names: the place, then the path, then a name in it."""
    return "/".join((place.name, *(part for part in (path, name) if part)))


def _chosen_at(place: Place, path: str, names: tuple[str, ...]) -> str:
    """What the audit row of entries chosen names: the folder, and the first of them."""
    said = json.dumps(names[:AUDITED_NAMES], ensure_ascii=False)
    more = len(names) - AUDITED_NAMES
    return f"{_at(place, path)}: {said}" + (f" and {more} more" if more > 0 else "")


def _answered(place: Place, result: Result) -> Result:
    """The script's answer: its refusal as its problem, any other failure as
    ``files_unreachable``, or what the place says of itself (``Place.lost``)."""
    if result.code in REFUSALS:
        raise Problem(REFUSALS[result.code])
    if result.code != 0:
        log.warning("a files script failed with %s: %r", result.code, result.err[-2000:])
        raise place.lost("files_unreachable")
    return result


def _asked(place: Place, argv: list[str]) -> Result:
    """``argv``, a short script that changes nothing, run in the place, answered
    (``_answered``)."""
    try:
        result = place.ask(argv)
    except _UNREACHABLE:
        log.warning("the files of %s could not be reached", place.name, exc_info=True)
        raise place.lost("files_unreachable") from None
    return _answered(place, result)


def _kind(place: Place, path: str) -> files.Kind:
    return files.parse_kind(_asked(place, files.kind_argv(place.layout, path)).out)


def _scanned(request: Request, place: Place, path: str, names: tuple[str, ...] = ()) -> int | None:
    """Look through the folder ``path``, or its entries ``names``, before it downloads, as an exec
    of its own whose find and du are each killed in the place at SCAN_SECONDS:
    ``folder_unreadable`` where something in it cannot be read, and ``folder_too_big``, or
    ``selection_too_big``, where it is over the limit. Its size, where there is a limit."""
    settings = request.app.state.files_settings.settings()
    limit = settings.folder_limit_bytes
    argv = files.scan_argv(place.layout, path, limit, SCAN_SECONDS, names)
    wait = 2 * SCAN_SECONDS + SCAN_MARGIN_SECONDS
    runtime = request.app.state.workspaces.runtime
    try:
        result = runtime.exec(place.container, argv, timeout=wait, again=True)
    except _UNREACHABLE:
        log.warning("a folder of %s could not be looked through", place.name, exc_info=True)
        raise place.lost("files_unreachable") from None
    if result.code in TIMED_OUT:
        raise Problem("folder_scan_timeout")
    if names and result.code in (files.NOT_FOUND, files.NOT_A_FILE) and result.out:
        raise Problem(REFUSALS[result.code], name=files.text(result.out))
    try:
        unreadable, size = files.parse_scan(_answered(place, result).out, measured=bool(limit))
    except ValueError:
        log.warning("a folder of %s could not be measured: %r", place.name, result.out[-2000:])
        raise Problem("files_unreachable") from None
    if unreadable is not None:
        raise Problem("folder_unreadable", path=unreadable)
    if size is not None and size > limit:
        code = "selection_too_big" if names else "folder_too_big"
        raise Problem(code, size=size, limit_mb=settings.folder_download_limit_mb)
    return size


async def _downloadable(
    request: Request, place: Place, path: str, person: int
) -> tuple[files.Kind, int | None]:
    """What ``path`` is, once it may be downloaded: a file, or a folder looked through, which
    holds a transfer's place while it is; and its size, a folder's only where there is a
    limit."""
    kind = await anyio.to_thread.run_sync(_kind, place, path)
    if kind.kind == "file":
        return kind, kind.size
    if kind.kind != "folder":
        raise Problem("not_a_file")
    with request.app.state.transfers.admit(person):
        return kind, await in_thread(_scanned, request, place, path)


async def _downloadable_chosen(
    request: Request, place: Place, path: str, names: tuple[str, ...], person: int
) -> tuple[str, int | None]:
    """What the zip of the entries ``names`` of the folder ``path`` is saved as, once they were
    looked through as a folder is, and their size, where there is a limit."""
    kind = await anyio.to_thread.run_sync(_kind, place, path)
    if kind.kind != "folder":
        raise Problem("not_a_folder")
    with request.app.state.transfers.admit(person):
        size = await in_thread(_scanned, request, place, path, names)
    return kind.selection_name(place.layout), size


# --- streams ------------------------------------------------------------------------------


async def _started(transfers: Transfers, place: Place, person: int, argv: list[str], *left: str):
    """``argv`` started as a stream, the files ``left`` removed by its end, and the place it
    holds, both given back by ``_ended``."""
    admitted = transfers.admit(person)
    admitted.__enter__()
    try:
        with anyio.CancelScope(shield=True):
            return await in_thread(transfers.start, place, argv, *left), admitted
    except BaseException:
        admitted.__exit__(None, None, None)
        raise


async def _ended(transfers: Transfers, place: Place, stream: Stream, admitted) -> None:
    """End the stream and give its place back, each whatever the others do, shielded."""
    with anyio.CancelScope(shield=True):
        try:
            await in_thread(transfers.end, place, stream)
        finally:
            try:
                transfers.forget(stream)
            finally:
                admitted.__exit__(None, None, None)


async def _streamed(
    transfers: Transfers, place: Place, person: int, argv: list[str], limit: int | None = None
):
    """The body of a download, or of a file opened: what ``argv`` writes, streamed. Its place is
    taken and its stream started only as the body starts, so an answer dropped before it holds
    nothing; one that cannot end whole is cut (TransferCut), and so is one with a ``limit``, in
    bytes, before the bytes that would go past it."""
    sent = 0
    with anyio.CancelScope(shield=True):  # what is taken here is always handed to the finally
        try:
            stream, admitted = await _started(transfers, place, person, argv)
        except BaseException as error:
            log.warning("a download from %s did not start: %r", place.name, error)
            raise TransferCut from None
    try:
        while chunk := await in_thread(stream.read, CHUNK_BYTES, TRANSFER_IDLE_SECONDS):
            sent += len(chunk)
            if limit is not None and sent > limit:
                raise StreamFailed("it grew past the largest file opened as text")
            yield chunk
        code = await in_thread(stream.wait, TRANSFER_IDLE_SECONDS)
        if code != 0:
            raise StreamFailed(f"it ended with {code}")
    except (OSError, StreamFailed, TransferIdle) as error:
        ended = transfers.ended_code(stream)
        if ended is not None:
            log.info("a download from %s was cut: %s", place.name, ended)
        else:
            log.warning("a download from %s was cut: %s %s", place.name, error, stream.said)
        raise TransferCut from None
    finally:
        await _ended(transfers, place, stream, admitted)


async def _refusal(stream: Stream, otherwise: str) -> str:
    """Why a stream's program ended before it took all its input: its refusal's code, where it
    refused as it checked, or ``otherwise``."""
    try:
        code = await in_thread(stream.wait, ENDED_SECONDS)
    except StreamFailed:
        return otherwise
    return REFUSALS.get(code, otherwise)


# --- the operations, in any place ----------------------------------------------------------


def _from_top(place: Place, path: str) -> str:
    """``path``, in full or from the top of the place's files, as one from the top, without a
    slash at either end; a full path must be the top's or one under it."""
    top = place.layout.volume
    if path.startswith("/"):
        if path != top and not path.startswith(f"{top}/"):
            raise Problem("file_path_refused")
        path = path.removeprefix(top)
    return path.strip("/")


def listed(place: Place, path: str) -> dict:
    """The answer of a listing: of the folder ``path``, or, where it names a file, of the folder
    the file is in, with the ``file`` as opening it judges it. Where nothing of the name is there,
    its folder is listed and the name is ``missing``. A path refused, and one whose folder cannot
    be listed either, keeps its refusal."""
    path = _from_top(place, path)
    try:
        return _folder(place, path)
    except Problem as problem:
        refused = problem
    folder, _, name = path.rpartition("/")
    if refused.code not in ("not_a_folder", "file_not_found") or name in ("", ".", ".."):
        raise refused
    try:
        kind = _kind(place, path)
    except Problem as problem:
        if problem.code != "file_not_found":
            raise
        kind = None
    if kind is not None and kind.kind != "file":
        raise refused
    try:
        answer = _folder(place, folder.rstrip("/"))
    except Problem as problem:
        raise (refused if problem.code in REFUSALS.values() else problem) from None
    if kind is not None:
        return {**answer, "file": {"name": name, "image": kind.image() is not None}}
    # A link that leads nowhere is not found either, and is there.
    if any(entry["name"] == name for entry in answer["entries"]):
        raise refused
    return {**answer, "missing": name}


def _folder(place: Place, path: str) -> dict:
    """The listing of the folder ``path``, which names no file."""
    found = files.parse_listing(
        _asked(place, files.list_argv(place.layout, path)).out, place.layout
    )
    answer = {
        "path": path,
        "file": None,
        "missing": None,
        "entries": [
            {
                "name": e.name,
                "kind": e.kind,
                "size": e.size,
                "changed": e.changed,
                "target": e.target,
                "deletable": e.deletable,
                "downloadable": e.downloadable,
                "image": e.image,
            }
            for e in found.entries
        ],
        "more": found.more,
        "now": found.now,
    }
    if found.top:
        answer["reserved"] = list(place.layout.hidden)
    return answer


async def checked(request: Request, place: Place, person: int, path: str) -> dict:
    """The answer of a download's check."""
    kind, size = await _downloadable(request, place, path, person)
    request.app.state.transfers.room(person)
    return {"kind": kind.kind, "name": kind.download_name(place.layout), "size": size}


async def checked_chosen(request: Request, place: Place, person: int, chosen: Chosen) -> dict:
    """The answer of the check of entries chosen, which are held for their download."""
    names = chosen.once()
    name, size = await _downloadable_chosen(request, place, chosen.path, names, person)
    request.app.state.transfers.room(person)
    selection = request.app.state.selections.keep(person, place, chosen.path, names)
    return {"selection": selection, "name": name, "size": size}


async def downloaded(
    request: Request, record: Record, place: Place, path: str | None, selection: str | None
) -> TransferResponse:
    """A download's answer: the path's, or the selection's."""
    transfers = request.app.state.transfers
    person = record.identity.person
    record.target = place.name if path is None else _at(place, path)
    if request.headers.get("sec-fetch-site") != "same-origin":
        raise Problem("origin_refused")
    if (path is None) == (selection is None):
        raise Problem("download_unclear")
    media = "application/zip"
    if selection is not None:
        held = request.app.state.selections.find(person, place, selection)
        record.target = _chosen_at(place, held.path, held.names)
        name, _ = await _downloadable_chosen(request, place, held.path, held.names, person)
        argv = files.zip_argv(place.layout, held.path, held.names)
    else:
        kind, _ = await _downloadable(request, place, path, person)
        name = kind.download_name(place.layout)
        if kind.kind == "folder":
            argv = files.zip_argv(place.layout, path)
        else:
            argv, media = files.cat_argv(place.layout, path), "application/octet-stream"
    transfers.room(person)
    headers = {"Content-Disposition": disposition(name), "Cache-Control": "no-store"}
    body = _streamed(transfers, place, person, argv)
    return TransferResponse(body, media_type=media, headers=headers)


async def opened(request: Request, place: Place, person: int, path: str) -> TransferResponse:
    """The answer of a file opened in the page, which no audit row says: so it is an image, by
    the name ``path`` resolved to, or text within the limit, and nothing else can be sent.
    Refused unless the browser says rcman's own pages ask, as a download is."""
    if request.headers.get("sec-fetch-site") != "same-origin":
        raise Problem("origin_refused")
    kind = await anyio.to_thread.run_sync(_kind, place, path)
    if kind.kind != "file":
        raise Problem("not_openable")
    image = kind.image()
    if image is not None:
        (ending, media), limit = image, None
    else:
        settings = request.app.state.files_settings.settings()
        ending, media, limit = "", files.TEXT_TYPE, settings.open_text_limit_bytes
        if kind.size is None or kind.size > limit:
            raise Problem(
                "file_too_big_to_open", size=kind.size, limit_kb=settings.open_text_limit_kb
            )
    transfers = request.app.state.transfers
    transfers.room(person)
    name = kind.download_name(place.layout)
    headers = {"Content-Disposition": disposition(name), "Cache-Control": "no-store"}
    argv = files.open_argv(place.layout, path, ending)
    body = _streamed(transfers, place, person, argv, limit)
    return TransferResponse(body, media_type=media, headers=headers)


async def uploaded(
    request: Request, record: Record, place: Place, path: str, name: str, overwrite: bool
) -> dict:
    """The request's body, streamed into the file, and the answer."""
    transfers = request.app.state.transfers
    record.target = _at(place, path, name)
    layout = place.layout
    temporary = files.temporary_name()
    checking = files.upload_argv(layout, path, name, temporary, overwrite, only_check=True)
    await anyio.to_thread.run_sync(_asked, place, checking)
    argv = files.upload_argv(layout, path, name, temporary, overwrite, only_check=False)
    # Removed by the stream's end where it is left: by the path as given, which holds no line
    # break, as the channel that removes it carries none.
    left = f"{layout.volume}/{path}/{temporary}" if path else f"{layout.volume}/{temporary}"
    stream, admitted = await _started(transfers, place, record.identity.person, argv, left)
    try:
        await anyio.to_thread.run_sync(record.let_through)
        chunks = request.stream().__aiter__()
        while True:
            try:
                with anyio.fail_after(TRANSFER_IDLE_SECONDS):
                    chunk = await chunks.__anext__()
            except StopAsyncIteration:
                break
            except TimeoutError:
                raise Problem("transfer_idle") from None
            if chunk:
                await in_thread(stream.write, chunk, TRANSFER_IDLE_SECONDS)
        stream.close_input()
        code = await in_thread(stream.wait, TRANSFER_IDLE_SECONDS)
    except ClientDisconnect:
        raise Problem("transfer_failed") from None  # nobody is there to be answered
    except (OSError, StreamFailed, TransferIdle) as error:
        ended = transfers.ended_code(stream)
        if ended is not None:
            raise Problem(ended) from None
        if isinstance(error, TransferIdle):
            raise Problem("transfer_idle") from None
        raise Problem(await _refusal(stream, "transfer_failed")) from None
    finally:
        await _ended(transfers, place, stream, admitted)
    if code in REFUSALS:
        raise Problem(REFUSALS[code])
    if code != 0:
        log.warning("an upload to %s ended with %s: %s", place.name, code, stream.said)
        raise Problem("transfer_failed")
    return {"name": name}


async def deleted(request: Request, record: Record, place: Place, chosen: Chosen) -> dict:
    """Delete the entries, the row written once the script has checked every name and before it
    is let delete any (``files.DELETE``), and answer what became of each."""
    transfers = request.app.state.transfers
    names = chosen.once()
    record.target = _chosen_at(place, chosen.path, names)
    argv = files.delete_argv(place.layout, chosen.path, names)
    stream, admitted = await _started(transfers, place, record.identity.person, argv)
    ends = time.monotonic() + DELETE_SECONDS
    out = b""

    def left() -> float:
        return max(0.0, ends - time.monotonic())

    try:
        try:
            while not out.startswith(files.DELETE_READY):
                chunk = await in_thread(stream.read, CHUNK_BYTES, TRANSFER_IDLE_SECONDS)
                if not chunk:
                    refused = await _refusal(stream, "")
                    if refused:
                        raise Problem(refused)
                    raise StreamFailed("it ended before it was ready to delete")
                out += chunk
            await anyio.to_thread.run_sync(record.let_through)
            await in_thread(stream.write, files.DELETE_GO, TRANSFER_IDLE_SECONDS)
            stream.close_input()
            while chunk := await in_thread(stream.read, CHUNK_BYTES, left()):
                out += chunk
        except (OSError, StreamFailed, TransferIdle) as error:
            log.warning("a delete in %s did not end: %s %s", place.name, error, stream.said)
            if not record.written:  # nothing was deleted
                ended = transfers.ended_code(stream)
                if ended is not None:
                    raise Problem(ended) from None
                raise await in_thread(place.lost, "files_unreachable") from None
        ended = transfers.ended_code(stream)
        if ended is not None:
            raise Problem(ended)
    finally:
        await _ended(transfers, place, stream, admitted)
    said = files.parse_deleted(out.removeprefix(files.DELETE_READY), names)
    if said.failed:
        log.warning("a delete in %s failed: %s", place.name, stream.said)
    return {
        "deleted": said.deleted,
        "absent": said.absent,
        "failed": [
            {"name": name, "code": code, "title": MESSAGES[code]}
            for code, those in (
                ("delete_failed", said.failed),
                ("delete_unfinished", said.unfinished),
            )
            for name in those
        ],
    }


# --- a workspace's routes --------------------------------------------------------------------


def _place(request: Request, person: int, workspace: int) -> Place:
    """The person's workspace's files, once it is ready."""
    service = request.app.state.workspaces
    return of_workspace(service, service.ready(person, workspace))


@router.get("")
def listing(
    request: Request,
    workspace: WorkspaceId,
    path: ListedPath,
    identity: Identity = Depends(current_user),
) -> dict:
    """The folder ``path``: its entries, folders first, at most ``files.LISTING_CAP`` of them,
    each with whether it is ``deletable`` and ``downloadable``, and how many ``more`` there are;
    ``now`` and each entry's ``changed`` by the workspace's clock, in seconds since the epoch; and
    at the top only, the names rcman keeps there (``reserved``), which are never listed and cannot
    be uploaded. Where ``path`` names a file, the folder it is in, with the ``file``: its ``name``
    and whether it opens as an ``image``, whether or not it is among the entries; and where nothing
    of its name is there, that folder with the name ``missing``. The answer's ``path`` is always
    the folder's, from the top."""
    return listed(_place(request, identity.person, workspace), path)


@router.get("/download/check")
async def check(
    request: Request,
    workspace: WorkspaceId,
    path: FilesPath,
    identity: Identity = Depends(current_user),
) -> dict:
    """Whether ``path`` may be downloaded now, asked before the download itself, a navigation
    whose answer the page never sees: its ``kind`` (file or folder), the ``name`` it is saved
    as, and its ``size`` (a folder's only where there is a limit); or the refusal."""
    place = await anyio.to_thread.run_sync(_place, request, identity.person, workspace)
    return await checked(request, place, identity.person, path)


@router.post("/download/check")
async def check_chosen(
    request: Request,
    workspace: WorkspaceId,
    chosen: Chosen,
    identity: Identity = Depends(current_user),
) -> dict:
    """Whether the entries chosen of a folder may be downloaded now, as one zip: the ``selection``
    that the download names, held for a while, the ``name`` the zip is saved as and, where there
    is a limit, their ``size``; or the refusal, with the ``name`` of an entry that is gone."""
    place = await anyio.to_thread.run_sync(_place, request, identity.person, workspace)
    return await checked_chosen(request, place, identity.person, chosen)


@router.get("/download", response_class=TransferResponse)
async def download(
    request: Request,
    workspace: WorkspaceId,
    path: FilesPath = None,
    selection: SelectionId = None,
    record: Record = Depends(Recorder("workspace.files.download"), scope="function"),
) -> TransferResponse:
    """The file ``path`` as it is, the folder ``path`` as a zip, or a zip of the entries of a
    ``selection``, streamed as the workspace writes it; a folder and a selection are looked
    through again first. A navigation, so it carries no Origin: refused unless the browser says it
    comes from rcman's own pages (``Sec-Fetch-Site: same-origin``)."""
    place = await anyio.to_thread.run_sync(_place, request, record.identity.person, workspace)
    return await downloaded(request, record, place, path, selection)


@router.get("/open", response_class=TransferResponse)
async def open_file(
    request: Request,
    workspace: WorkspaceId,
    path: FilesPath,
    identity: Identity = Depends(current_user),
) -> TransferResponse:
    """The file ``path`` for the page to show, streamed: as an image where the name it resolves to
    ends as one's (``files.IMAGE_TYPES``), whatever its size, and as plain text otherwise, within
    the limit of the files settings (``file_too_big_to_open``, with its ``size`` and
    ``limit_kb``). Not recorded. Refused unless the browser says rcman's own pages ask
    (``Sec-Fetch-Site: same-origin``), and sent as an attachment, so that its address shows
    nothing."""
    place = await anyio.to_thread.run_sync(_place, request, identity.person, workspace)
    return await opened(request, place, identity.person, path)


@router.put("")
async def upload(
    request: Request,
    workspace: WorkspaceId,
    path: FilesPath,
    name: FileName,
    overwrite: Overwrite = False,
    record: Record = Depends(Recorder("workspace.files.upload"), scope="function"),
) -> dict:
    """The request's body, streamed into the file ``name`` of the folder ``path``. A name a file
    has is refused without ``overwrite`` (``file_exists``), and a name a folder or a link has is
    always refused; each checked before the body is read, and again as it is written. Recorded
    as it is let through, before its first byte."""
    place = await anyio.to_thread.run_sync(_place, request, record.identity.person, workspace)
    return await uploaded(request, record, place, path, name, overwrite)


@router.post("/delete")
async def delete(
    request: Request,
    workspace: WorkspaceId,
    chosen: Chosen,
    record: Record = Depends(Recorder("workspace.files.delete"), scope="function"),
) -> dict:
    """Delete the entries ``names`` of the folder ``path``, each folder with what is in it and a
    link without what it leads to: which were ``deleted``, which were not there (``absent``), and
    which ``failed``, each with a code and its words. A name that may not be deleted refuses them
    all. Recorded as it is let through, before anything is deleted."""
    place = await anyio.to_thread.run_sync(_place, request, record.identity.person, workspace)
    return await deleted(request, record, place, chosen)
