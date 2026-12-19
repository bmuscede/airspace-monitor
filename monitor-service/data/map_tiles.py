"""
The map under the radar, served from the Pi.

Tiles are fetched from OpenStreetMap (or map.tile_url) once and kept under
data/map-tiles/, so the map still draws when the Pi is offline, and the tile
servers are asked once per tile rather than once per page load, as their
usage policy asks. A receiver's map is a few dozen tiles at a handful of zoom
levels, so the cache stays small; it is capped all the same.
"""
import os
import tempfile
import threading
import time
from dataclasses import dataclass
from typing import Callable, Optional

import requests

from utils.logs import GetLogger

DEFAULT_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png"

# OpenStreetMap's tile policy asks for a User-Agent that names the app and how
# to reach whoever runs it. Requests with a library's default are refused.
USER_AGENT = "AirspaceMonitor/1.0 (+https://github.com/bmuscede/airspace-monitor)"

# A cached tile is used as it is for this long, then fetched again when the
# Pi is online. An old tile still beats no tile, so it is served whenever a
# refresh fails.
REFRESH_AFTER_SECONDS = 30 * 24 * 60 * 60

# Upper bound on cached tiles. The oldest are dropped past it.
MAX_TILES = 4000

REQUEST_TIMEOUT_SECONDS = 10

MAX_ZOOM = 19


@dataclass
class Tile:
    """A tile to serve: a file in the cache."""
    path: str
    # True when it is older than REFRESH_AFTER_SECONDS and could not be refreshed.
    stale: bool = False


class TileError(Exception):
    """No tile to serve. `missing` is True when the tile server says the tile does not exist."""

    def __init__(self, message: str, missing: bool = False):
        super().__init__(message)
        self.missing = missing


class TileCache:
    def __init__(self, directory: str, url: str = DEFAULT_TILE_URL, clock: Callable[[], float] = time.time,
                 max_tiles: int = MAX_TILES, logger=None):
        self.logger = logger if logger is not None else GetLogger("MapTiles")
        self.directory = directory
        self.url = url or DEFAULT_TILE_URL
        self._clock = clock
        self._max_tiles = max_tiles
        self._evict_lock = threading.Lock()
        self._count: Optional[int] = None

    def Get(self, zoom: int, x: int, y: int) -> Tile:
        """
        The tile, from the cache when it is there and recent, else from the
        tile server (and cached). Raises TileError when there is none to serve.
        """
        if not (0 <= zoom <= MAX_ZOOM and 0 <= x < 2 ** zoom and 0 <= y < 2 ** zoom):
            raise TileError(f"There is no tile {zoom}/{x}/{y}.", missing=True)

        path = os.path.join(self.directory, str(zoom), str(x), f"{y}.png")
        age = self._age(path)
        if age is not None and age < REFRESH_AFTER_SECONDS:
            return Tile(path)

        try:
            self._fetch(zoom, x, y, path)
            return Tile(path)
        except TileError as error:
            if age is not None and not error.missing:
                # Offline, or the server is struggling: last month's map is fine.
                return Tile(path, stale=True)
            raise

    def _age(self, path: str) -> Optional[float]:
        try:
            return self._clock() - os.path.getmtime(path)
        except OSError:
            return None

    def _fetch(self, zoom: int, x: int, y: int, path: str) -> None:
        url = self.url.format(z=zoom, x=x, y=y)
        try:
            response = requests.get(url, headers={"User-Agent": USER_AGENT}, timeout=REQUEST_TIMEOUT_SECONDS)
        except Exception as e:
            raise TileError(f"The tile server could not be reached: {e}")

        if response.status_code == 404:
            raise TileError(f"The tile server has no tile {zoom}/{x}/{y}.", missing=True)
        if response.status_code != 200:
            raise TileError(f"The tile server answered {response.status_code}.")
        content = response.content
        if not content.startswith(b"\x89PNG"):
            # A captive portal or an error page with a 200: not worth keeping.
            raise TileError("The tile server sent something that is not a PNG.")

        is_new = not os.path.exists(path)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        handle, temporary = tempfile.mkstemp(prefix=".tile.", dir=os.path.dirname(path))
        try:
            with os.fdopen(handle, "wb") as tile:
                tile.write(content)
            os.replace(temporary, path)
        except Exception:
            try:
                os.remove(temporary)
            except OSError:
                pass
            raise
        if is_new:
            self._added()

    def _added(self) -> None:
        """Counts a new tile in, dropping the oldest tenth once the cap is passed."""
        with self._evict_lock:
            if self._count is None:
                self._count = sum(len(files) for _, _, files in os.walk(self.directory))
            else:
                self._count += 1
            if self._count <= self._max_tiles:
                return
            tiles = []
            for root, _, files in os.walk(self.directory):
                for name in files:
                    full = os.path.join(root, name)
                    try:
                        tiles.append((os.path.getmtime(full), full))
                    except OSError:
                        pass
            tiles.sort()
            drop = len(tiles) - int(self._max_tiles * 0.9)
            for _, full in tiles[:max(drop, 0)]:
                try:
                    os.remove(full)
                except OSError:
                    pass
            self._count = len(tiles) - max(drop, 0)
            self.logger.info(f"Map tile cache passed {self._max_tiles} tiles; dropped the {max(drop, 0)} oldest.")
