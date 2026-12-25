"""The shared space as the service keeps it (backend/rcman/shared.py) and through its routes
(backend/rcman/routers/shared.py), on the host runtime."""

from pathlib import Path

from rcman.runtime import SHARED_NAME

from tests.conftest import ALICE, BOB, as_user, changing, made_workspace
from tests.until import until

FILES = "/api/shared/files"


def test_the_shared_space_is_up_after_the_restore(app, client, runtime):
    until(lambda: app.state.shared.ready)
    assert runtime.running(SHARED_NAME)
    assert Path(runtime.layout(SHARED_NAME).volume).is_dir()
    assert SHARED_NAME not in runtime.labelled()  # no workspace


def test_one_person_uploads_to_the_shared_space_and_another_lists_downloads_and_deletes_it(
    app, client
):
    """The other's workspace is stopped, which the shared space does not need."""
    until(lambda: app.state.shared.ready)
    theirs = made_workspace(client, BOB, "theirs")
    r = client.post(f"/api/workspaces/{theirs['id']}/stop", headers=changing(BOB))
    assert r.status_code == 200, r.text

    sent = {"path": "", "name": "report.txt"}
    r = client.put(FILES, params=sent, content=b"report", headers=changing(ALICE))
    assert r.status_code == 200, r.text

    listed = client.get(FILES, params={"path": ""}, headers=as_user(BOB)).json()
    (entry,) = listed["entries"]
    assert (entry["name"], entry["size"], entry["deletable"]) == ("report.txt", 6, True)
    full = f"{app.state.shared.place(1).layout.volume}/report.txt"
    named = client.get(FILES, params={"path": full}, headers=as_user(BOB)).json()
    assert (named["path"], named["file"]) == ("", {"name": "report.txt", "image": False})
    navigation = {**as_user(BOB), "Sec-Fetch-Site": "same-origin"}
    r = client.get(f"{FILES}/download", params={"path": "report.txt"}, headers=navigation)
    assert (r.status_code, r.content) == (200, b"report")
    chosen = {"path": "", "names": ["report.txt"]}
    r = client.post(f"{FILES}/delete", json=chosen, headers=changing(BOB))
    assert r.json() == {"deleted": ["report.txt"], "absent": [], "failed": []}
    assert client.get(FILES, params={"path": ""}, headers=as_user(BOB)).json()["entries"] == []
