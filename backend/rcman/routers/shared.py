"""The shared space's files, under ``/api/shared/files``, for everyone signed in, whatever their
workspaces' state: the routes of a workspace's files (routers/files.py), which says what each
does, over the shared space (shared.py). While its container is being made each answers
``shared_starting``, and ``files_unreachable`` where that failed."""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request

from rcman.audit import Record, Recorder
from rcman.identity import Identity, current_user
from rcman.routers import files
from rcman.routers.files import Chosen, FileName, FilesPath, ListedPath, Overwrite, SelectionId

router = APIRouter(prefix="/api/shared/files", tags=["files"])


@router.get("")
def listing(request: Request, path: ListedPath, identity: Identity = Depends(current_user)) -> dict:
    """The folder ``path`` of the shared space, or the one the file ``path`` is in, as a
    workspace's is listed; nothing in it is ``reserved``."""
    return files.listed(request.app.state.shared.place(identity.person), path)


@router.get("/download/check")
async def check(
    request: Request, path: FilesPath, identity: Identity = Depends(current_user)
) -> dict:
    """Whether ``path`` may be downloaded now, as of a workspace's files."""
    place = request.app.state.shared.place(identity.person)
    return await files.checked(request, place, identity.person, path)


@router.post("/download/check")
async def check_chosen(
    request: Request, chosen: Chosen, identity: Identity = Depends(current_user)
) -> dict:
    """Whether the entries chosen of a folder may be downloaded now, as of a workspace's files."""
    place = request.app.state.shared.place(identity.person)
    return await files.checked_chosen(request, place, identity.person, chosen)


@router.get("/download", response_class=files.TransferResponse)
async def download(
    request: Request,
    path: FilesPath = None,
    selection: SelectionId = None,
    record: Record = Depends(Recorder("shared.files.download"), scope="function"),
) -> files.TransferResponse:
    """A file, a folder as a zip, or a zip of a selection, as of a workspace's files. A
    navigation, refused unless the browser says it comes from rcman's own pages
    (``Sec-Fetch-Site: same-origin``)."""
    place = request.app.state.shared.place(record.identity.person)
    return await files.downloaded(request, record, place, path, selection)


@router.get("/open", response_class=files.TransferResponse)
async def open_file(
    request: Request, path: FilesPath, identity: Identity = Depends(current_user)
) -> files.TransferResponse:
    """A file for the page to show, as of a workspace's files: an image by its name, or text
    within the limit. Not recorded, and refused unless the browser says rcman's own pages ask
    (``Sec-Fetch-Site: same-origin``)."""
    place = request.app.state.shared.place(identity.person)
    return await files.opened(request, place, identity.person, path)


@router.put("")
async def upload(
    request: Request,
    path: FilesPath,
    name: FileName,
    overwrite: Overwrite = False,
    record: Record = Depends(Recorder("shared.files.upload"), scope="function"),
) -> dict:
    """The request's body, streamed into the file ``name`` of the folder ``path``, as into a
    workspace's."""
    place = request.app.state.shared.place(record.identity.person)
    return await files.uploaded(request, record, place, path, name, overwrite)


@router.post("/delete")
async def delete(
    request: Request,
    chosen: Chosen,
    record: Record = Depends(Recorder("shared.files.delete"), scope="function"),
) -> dict:
    """Delete the entries ``names`` of the folder ``path``, for everyone, as of a workspace's
    files."""
    place = request.app.state.shared.place(record.identity.person)
    return await files.deleted(request, record, place, chosen)
