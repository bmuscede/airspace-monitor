"""
The map tile proxy: fetched once, kept, served stale when offline.

requests.get is faked, as in test_flightaware.py; the cache is a tmp_path.
"""
import os
import time

import pytest
from fastapi.testclient import TestClient

from controller import api
from data import map_tiles
from data.map_tiles import REFRESH_AFTER_SECONDS, USER_AGENT, TileCache, TileError

PNG = b"\x89PNG\r\n\x1a\nfake tile"


class Clock:
    """Starts at the real time, since tile ages come from file times."""

    def __init__(self):
        self.now = time.time()

    def __call__(self):
        return self.now


class FakeResponse:
    def __init__(self, status=200, content=PNG):
        self.status_code = status
        self.content = content


@pytest.fixture
def upstream(monkeypatch):
    """requests.get replaced: returns (calls, set_answer)."""
    calls = []
    answer = {"value": FakeResponse()}

    def get(url, headers=None, timeout=None):
        calls.append((url, headers))
        value = answer["value"]
        if isinstance(value, Exception):
            raise value
        return value

    monkeypatch.setattr(map_tiles.requests, "get", get)
    return calls, lambda value: answer.__setitem__("value", value)


@pytest.fixture
def clock():
    return Clock()


@pytest.fixture
def cache(tmp_path, clock):
    return TileCache(str(tmp_path / "tiles"), url="https://tiles.example/{z}/{x}/{y}.png", clock=clock)


def age(path, clock, seconds):
    os.utime(path, (clock.now - seconds, clock.now - seconds))


def test_a_tile_is_fetched_once_and_kept(cache, upstream):
    calls, _ = upstream
    tile = cache.Get(10, 301, 366)
    assert open(tile.path, "rb").read() == PNG
    assert tile.path.endswith(os.path.join("10", "301", "366.png"))
    assert calls == [("https://tiles.example/10/301/366.png", {"User-Agent": USER_AGENT})]

    cache.Get(10, 301, 366)
    assert len(calls) == 1


def test_an_old_tile_is_fetched_again(cache, upstream, clock):
    calls, _ = upstream
    tile = cache.Get(10, 301, 366)
    age(tile.path, clock, REFRESH_AFTER_SECONDS + 1)
    assert cache.Get(10, 301, 366).stale is False
    assert len(calls) == 2


@pytest.mark.parametrize("failure", [ConnectionError("offline"), FakeResponse(503), FakeResponse(200, b"<html>login</html>")])
def test_an_old_tile_is_served_when_it_cannot_be_refreshed(cache, upstream, clock, failure):
    _, answer = upstream
    tile = cache.Get(10, 301, 366)
    age(tile.path, clock, REFRESH_AFTER_SECONDS + 1)
    answer(failure)
    assert cache.Get(10, 301, 366).stale is True


def test_no_tile_at_all_is_an_error_and_nothing_is_kept(cache, upstream, tmp_path):
    _, answer = upstream
    answer(FakeResponse(200, b"<html>captive portal</html>"))
    with pytest.raises(TileError) as error:
        cache.Get(10, 301, 366)
    assert not error.value.missing
    assert not os.path.exists(os.path.join(cache.directory, "10", "301", "366.png"))

    answer(FakeResponse(404))
    with pytest.raises(TileError) as error:
        cache.Get(10, 301, 366)
    assert error.value.missing


@pytest.mark.parametrize("zoom,x,y", [(3, 8, 0), (3, 0, 8), (20, 0, 0)])
def test_a_tile_off_the_map_is_missing_without_asking(cache, upstream, zoom, x, y):
    calls, _ = upstream
    with pytest.raises(TileError) as error:
        cache.Get(zoom, x, y)
    assert error.value.missing
    assert calls == []


def test_the_oldest_tiles_go_once_the_cap_is_passed(tmp_path, upstream, clock):
    cache = TileCache(str(tmp_path / "tiles"), clock=clock, max_tiles=5)
    paths = []
    for x in range(6):
        paths.append(cache.Get(3, x, 0).path)
        age(paths[-1], clock, 1000 - x)
    remaining = [p for p in paths if os.path.exists(p)]
    assert len(remaining) == 4
    assert not os.path.exists(paths[0]) and not os.path.exists(paths[1])


def test_the_route_serves_tiles_and_says_why_there_is_none(cache, upstream):
    _, answer = upstream

    class Controller:
        mapTiles = cache

    api.AttachController(Controller())
    try:
        client = TestClient(api.app)
        response = client.get("/api/map/tiles/10/301/366.png")
        assert response.status_code == 200
        assert response.headers["content-type"] == "image/png"
        assert response.content == PNG

        answer(ConnectionError("offline"))
        assert client.get("/api/map/tiles/10/302/366.png").status_code == 502
        answer(FakeResponse(404))
        assert client.get("/api/map/tiles/10/303/366.png").status_code == 404
        assert client.get("/api/map/tiles/3/9/0.png").status_code == 404
    finally:
        del api.app.state.controller
