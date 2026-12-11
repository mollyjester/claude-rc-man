"""The signed-in person's workspaces: listing them, with the ports each forwards, making,
rebuilding, stopping, starting, pausing, resuming and deleting them, and whether a workspace's
devcontainer.json changed since it was made or last rebuilt. An administrator may stop, pause
and resume anyone's workspace too."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends, Path, Request
from pydantic import BaseModel, Field

from helpers import rules
from rcman import db, people
from rcman import everyone as everyone_
from rcman.audit import Record, Recorder
from rcman.identity import Identity, current_user
from rcman.problems import Problem, ruled

router = APIRouter(prefix="/api/workspaces", tags=["workspaces"])
WorkspaceName = ruled(rules.WORKSPACE_NAME)
WorkspaceId = Annotated[int, Path(ge=1, description="The workspace's id.")]


class NewWorkspace(BaseModel):
    name: WorkspaceName = Field(description="The workspace's name, which is yours alone.")


class Rebuild(BaseModel):
    confirm: bool = Field(
        False,
        description=(
            "True: you accept that the workspace's server and terminal stop while its "
            "container is made again. A rebuild that is not confirmed is refused."
        ),
    )


def owned(request: Request, person: int, workspaces: list) -> list[dict]:
    """The person's own ``workspaces`` as the API shows them, each with its forwarded ports
    (``ports``: each port, its label and its address, none while forwarding is off), whose hosts
    are marked as wanted, since their owner is shown them (forward.Forwarding.shown). Only for
    the person's own: nothing that lists another's workspaces gives their ports."""
    service, forwarding = request.app.state.workspaces, request.app.state.forward
    found = service.listing(workspaces)
    for workspace, entry in zip(workspaces, found, strict=True):
        entry["ports"] = forwarding.shown(person, workspace)
    return found


def listing(request: Request, identity: Identity) -> list[dict]:
    """The person's workspaces as the API shows them, each shown to the watch."""
    service = request.app.state.workspaces
    found = owned(request, identity.person, service.of_person(identity.person))
    request.app.state.watch.listed(identity.email, {w["name"]: w["server"] for w in found})
    return found


@router.get("")
def workspaces(request: Request, identity: Identity = Depends(current_user)) -> dict:
    """The person's workspaces, the Claude Code version a server started now would run
    (``claude_approved``, None where none is installed), to set beside the version each
    server runs, whether an upgrade of rcman is under way (``rcman_upgrading``), while
    which no workspace is made, and whether ports are forwarded now (``forwarding``)."""
    return {
        "workspaces": listing(request, identity),
        "claude_approved": request.app.state.versions.approved(),
        "rcman_upgrading": request.app.state.workspaces.upgrading(),
        "forwarding": request.app.state.forward.on(),
    }


def person_of(request: Request, identity: Identity) -> people.Person:
    """The signed-in person as the people table has them, which a workspace is made for."""
    con = db.connect(request.app.state.settings.database)
    try:
        return people.by_id(con, identity.person)
    finally:
        con.close()


@router.post("", status_code=202)
def create(
    body: NewWorkspace, request: Request, record: Record = Depends(Recorder("workspace.create"))
) -> dict:
    """Make a workspace; it is made in the background, and listed as creating until then."""
    record.target = body.name
    service = request.app.state.workspaces
    made = service.create(person_of(request, record.identity), body.name)
    return {"workspace": owned(request, record.identity.person, [made])[0]}


@router.get("/{workspace}/devcontainer")
def devcontainer(
    workspace: WorkspaceId, request: Request, identity: Identity = Depends(current_user)
) -> dict:
    """Whether the workspace's devcontainer.json, or the Dockerfile it builds from, changed since
    the workspace was made or last rebuilt (``changed``); null where that is not known: the
    workspace is not ready, is being rebuilt, has no container or no record of the file, or the
    file cannot be read."""
    service = request.app.state.workspaces
    return {"changed": service.devcontainer_changed(identity.person, workspace)}


@router.post("/{workspace}/rebuild", status_code=202)
def rebuild(
    workspace: WorkspaceId,
    body: Rebuild,
    request: Request,
    record: Record = Depends(Recorder("workspace.rebuild")),
) -> dict:
    """Rebuild the workspace on its volume from what its devcontainer.json asks for now, in the
    background: its server and terminal stop while its container is made again, and its server
    is started again afterwards if it ran. A failed workspace that kept its volume is made ready
    so. Listed as rebuilding until then (``rebuild``)."""
    service = request.app.state.workspaces
    found = service.owned(record.identity.person, workspace)
    record.target = found.name
    started = service.rebuild(person_of(request, record.identity), found.id, body.confirm)
    return {"workspace": owned(request, record.identity.person, [started])[0]}


@router.post("/{workspace}/stop")
def stop(
    workspace: WorkspaceId,
    request: Request,
    record: Record = Depends(Recorder("workspace.stop")),
) -> dict:
    """Stop the workspace's container, keeping its volume, its files and its image, to free
    what it uses: its server is stopped first, keeping its sessions, and its terminal and
    forwarded ports are closed; what runs in it and the containers in it are lost, and its /tmp
    is kept with its container. It stays stopped, whatever restarts rcman or the machine, until
    it is started. Its owner, and an administrator, may stop it; an administrator stopping
    another person's is recorded as themselves, the target the owner's address and the
    workspace's name, and is answered the workspace as the Everyone page shows it
    (``everyone.shown``). A paused workspace is resumed first. A container that does not stop
    leaves it running (``workspace_stop_failed``), and one that cannot be resumed leaves it
    paused (``workspace_resume_failed``)."""
    return _powered(request, record, workspace, request.app.state.workspaces.stop)


@router.post("/{workspace}/pause")
def pause(
    workspace: WorkspaceId,
    request: Request,
    record: Record = Depends(Recorder("workspace.pause")),
) -> dict:
    """Pause the workspace's container: every process in it is frozen where it is, its server
    among them, which is not stopped and keeps its sessions, until it is resumed; it uses no
    CPU meanwhile, and keeps the memory it holds. Its terminal, forwarded ports, downloads and
    uploads are ended first, and nothing reaches it while it is paused. A restart or an upgrade
    of rcman leaves it paused; a restart of the machine leaves it stopped. Its owner, and an
    administrator, may pause it, as they may stop it (the Stop's own words say how an
    administrator's is recorded and answered). Refused where the runtime cannot pause one
    (``workspace_not_pausable``); a container that is not paused leaves it running
    (``workspace_pause_failed``)."""
    return _powered(request, record, workspace, request.app.state.workspaces.pause)


@router.post("/{workspace}/resume")
def resume(
    workspace: WorkspaceId,
    request: Request,
    record: Record = Depends(Recorder("workspace.resume")),
) -> dict:
    """Resume a paused workspace: every process in its container goes on from where it was,
    its server among them. Its owner, and an administrator, may resume it, as they may stop it.
    A container that does not go on leaves it paused (``workspace_resume_failed``)."""
    return _powered(request, record, workspace, request.app.state.workspaces.resume)


def _powered(request: Request, record: Record, workspace: int, act) -> dict:
    """``act`` (a Stop, a Pause or a Resume) done to the workspace, by its owner or an
    administrator; another's is as if it were not there. An administrator's of another person's
    is recorded as themselves, the target the owner's address and the workspace's name, and is
    answered the workspace as the Everyone page shows it (``everyone.shown``)."""
    service = request.app.state.workspaces
    identity = record.identity
    found = service.get(workspace)
    if found is None or (found.person != identity.person and not identity.admin):
        raise Problem("workspace_not_found")
    if found.person == identity.person:
        record.target = found.name
        return {"workspace": owned(request, identity.person, [act(found)])[0]}
    con = db.connect(request.app.state.settings.database)
    try:
        owner = people.by_id(con, found.person)
    finally:
        con.close()
    record.target = f"{owner.email if owner else found.person}/{found.name}"
    return {"workspace": everyone_.shown(service.listing([act(found)])[0])}


@router.post("/{workspace}/start", status_code=202)
def start(
    workspace: WorkspaceId,
    request: Request,
    record: Record = Depends(Recorder("workspace.start")),
) -> dict:
    """Start a stopped workspace, in the background, as rcman brings its workspaces back when it
    starts: its container is started, or made again on its volume from the image it was made
    from where it was lost, its postStartCommand runs, and its server is started with the
    approved Claude Code version if it ran when the workspace was stopped. Listed as starting
    until then (``starting``); a container that does not come up leaves it stopped, with why.
    Only its owner may start it."""
    service = request.app.state.workspaces
    found = service.owned(record.identity.person, workspace)
    record.target = found.name
    started = service.start(found)
    return {"workspace": owned(request, record.identity.person, [started])[0]}


@router.delete("/{workspace}")
def delete(
    workspace: WorkspaceId,
    request: Request,
    record: Record = Depends(Recorder("workspace.delete")),
) -> dict:
    """Delete a workspace and everything in it, its server too."""
    service = request.app.state.workspaces
    found = service.owned(record.identity.person, workspace)
    record.target = found.name
    service.delete(found)
    return {"deleted": found.id}
