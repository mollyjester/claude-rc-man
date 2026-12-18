"""All workspaces and their servers, for administrators (backend/rcman/everyone.py)."""

from types import SimpleNamespace

from rcman import everyone, limits

from tests.conftest import ALICE, BOB, CAROL, changing, made_workspace, signed_in


def request_for(app):
    return SimpleNamespace(app=app)


def by_email(entries):
    return {e["email"]: e for e in entries}


def test_every_person_is_listed_with_their_workspaces_devices_and_servers(app, client):
    alpha = made_workspace(client, ALICE, "alpha")
    beta = made_workspace(client, BOB, "beta")
    signed_in(app, alpha)
    client.post("/api/servers", json={"workspace": alpha["id"]}, headers=changing(ALICE))
    alice = app.state.workspaces.get(alpha["id"]).person
    to_alpha = f"/api/people/{alice}/workspaces/{alpha['id']}"
    two_cores = {"memory": None, "cpu": "2", "pids": None}
    client.put(f"{to_alpha}/limits", json=two_cores, headers=changing(ALICE))
    client.put(f"{to_alpha}/speed", json={"speed": "0.5"}, headers=changing(ALICE))
    found = by_email(everyone.everyone(request_for(app)))
    assert set(found) == {ALICE, BOB, CAROL}
    [shown] = found[ALICE]["workspaces"]
    assert (shown["name"], shown["state"], shown["server"]["state"]) == (
        "alpha",
        "ready",
        "trust_prompt",
    )
    assert set(shown) == {
        "id",
        "name",
        "device",
        "state",
        "server",
        "server_error",
        "claude_version",
        "stoppable",
        "stopping",
        "speed",
        "cpu",
    }  # nothing more of it: not its source, its log or its error
    assert set(shown["server"]) == set(everyone.SERVER_FIELDS)
    assert "screen" not in str(shown) and "environment_url" not in str(shown)
    [other] = found[BOB]["workspaces"]
    assert (other["name"], other["server"]) == ("beta", None)
    assert (shown["device"], other["device"]) == (
        f"rcman-ws-{alpha['id']}",
        f"rcman-ws-{beta['id']}",
    )
    # The speed, and the CPU its slice is given: half of its limit, or all the machine's.
    assert (shown["speed"], shown["cpu"]) == ("0.5", "1")
    whole = limits.format_cpu(limits.cores() * limits.PERCENT_PER_CORE)
    assert (other["speed"], other["cpu"]) == ("1", whole)
    assert found[ALICE]["id"] == alice
    assert set(found[CAROL]) == {"id", "email", "workspaces"}
    assert (found[CAROL]["email"], found[CAROL]["workspaces"]) == (CAROL, [])
