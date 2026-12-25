"""The way into rcman for a browser that is not signed in (backend/rcman/routers/auth.py)."""

import html
from urllib.parse import parse_qs, urlsplit

from rcman.sealing import Sealer

from tests.conftest import ALICE, changing

# A page as Caddy sends it on, unescaped after ``rd=``, with an ``error`` of its own.
PAGE = "/?workspace=1&tab=files&path=work%2Fa%20b+c.txt&error=no&line=120"
MICROSOFT = {
    "enabled": True,
    "client_id": "0b1c2d3e-4f5a-6b7c-8d9e-0f1a2b3c4d5e",
    "tenant_id": "1b1c2d3e-4f5a-6b7c-8d9e-0f1a2b3c4d5e",
    "client_secret": "secret",
}


def test_the_page_asked_for_keeps_its_whole_query_through_either_sign_in(app, client):
    def returned_to(address: str) -> list[str]:
        return parse_qs(urlsplit(address).query)["rd"]

    r = client.get(f"/oauth2/start?rd={PAGE}", follow_redirects=False)
    assert r.status_code == 303
    assert returned_to(r.headers["location"]) == [PAGE]

    app.state.sealer = Sealer("0" * 64)
    r = client.put("/api/microsoft/settings", json=MICROSOFT, headers=changing(ALICE))
    assert r.status_code == 200, r.text
    r = client.get(f"/oauth2/start?rd={PAGE}")
    links = [html.unescape(part.split('"')[0]) for part in r.text.split('class="button" href="')]
    assert [returned_to(link) for link in links[1:]] == [[PAGE], [PAGE]]
    assert 'role="alert"' not in r.text  # the page's own error is no refusal
