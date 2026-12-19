import csv
import os
import tempfile
import threading
import time
from typing import Any, Dict, Optional

import requests

from models import UNKNOWN
from utils.logs import GetLogger

# Where "Update DB" downloads from by default. Overridable with the
# aircraft_database.url config key.
DEFAULT_DB_URL = "https://opensky-network.org/datasets/metadata/aircraftDatabase.csv"

# The columns we read. OpenSky has shipped the database with these names in
# both its original export and its later "complete" export.
HEX_COLUMN = "icao24"
REG_COLUMN = "registration"
TYPE_COLUMN = "typecode"

# A download with fewer usable rows than this is treated as broken (an error
# page, a truncated transfer) and is not allowed to replace a working database.
MIN_VALID_ROWS = 10_000

# Separates registration and type inside one packed cache value.
_FIELD_SEPARATOR = "\t"

class AircraftDatabase:
    """
    Converts ICAO hex to (registration, type) lookups from the OpenSky aircraft CSV.

    The cache is built for a 512 MB Pi Zero 2 W. Half a million rows held as a
    dict of dicts took ~170 MB; keying on the hex as an int and packing the two
    fields into one string holds the same rows in ~60 MB. Rows with neither a
    registration nor a type are not kept at all.

    Loading takes a while on a Pi, so the controller loads in the background.
    Until it finishes every lookup comes back UNKNOWN, and the hardware loop
    simply asks again on the next sweep.
    """

    def __init__(self, dbPath: str, updatePath: Optional[str] = None,
                 url: str = DEFAULT_DB_URL, background: bool = False):
        self.logger = GetLogger("AircraftDatabase")

        # The bundled CSV, and where a fresh download is kept. The download is
        # preferred whenever it exists.
        self.dbPath = dbPath
        self.updatePath = updatePath
        self.dbURL = url or DEFAULT_DB_URL

        self.dbCache: Dict[int, str] = {}
        self.isUpdating = False
        self.isLoaded = False

        # How the download DownloadDatabase() is running (or last ran) is
        # going, for GET /api/update-db. Replaced whole, never edited in place,
        # so a reader on another thread never sees half an update.
        self._update: Dict[str, Any] = {"progress": None, "started_at": None, "finished_at": None, "error": None}

        if background:
            threading.Thread(target=self.LoadIntoMemory, name="aircraft-db-load", daemon=True).start()
        else:
            self.LoadIntoMemory()

    @property
    def activePath(self) -> str:
        """The file lookups come from: the download if there is one, else the bundled CSV."""
        if self.updatePath and os.path.exists(self.updatePath):
            return self.updatePath
        return self.dbPath

    def DownloadDatabase(self) -> bool:
        """
        Fetches a fresh copy of the database and swaps it in.

        The download lands in a temporary file and only replaces anything once
        it has parsed as an aircraft database. A failed or partial download, or
        an HTML error page, leaves the current database exactly as it was.
        """
        if self.isUpdating:
            # Already updating so just abort.
            return False

        self.isUpdating = True
        self._update = {"progress": None, "started_at": time.time(), "finished_at": None, "error": None}
        self.logger.info(f"Starting database download from {self.dbURL}...")

        target = self.updatePath or self.dbPath
        directory = os.path.dirname(os.path.abspath(target))
        tempPath = None

        try:
            os.makedirs(directory, exist_ok=True)
            handle, tempPath = tempfile.mkstemp(prefix=".aircraft_db.", suffix=".csv", dir=directory)
            with os.fdopen(handle, "wb") as dbFile:
                with requests.get(self.dbURL, stream=True, timeout=60) as req:
                    req.raise_for_status()
                    try:
                        total = int(req.headers.get("Content-Length", ""))
                    except ValueError:
                        total = None
                    done = 0
                    for chunk in req.iter_content(chunk_size=65536):
                        dbFile.write(chunk)
                        done += len(chunk)
                        if total:
                            self._update = {**self._update, "progress": min(1.0, done / total)}

            cache = self._parse(tempPath)
            if cache is None or len(cache) < MIN_VALID_ROWS:
                rows = 0 if cache is None else len(cache)
                self.logger.error(f"Downloaded file is not a usable aircraft database ({rows} rows). Keeping the current one.")
                self._update = {**self._update, "error": f"The download was not a usable aircraft database ({rows} rows). The current one was kept."}
                return False

            os.replace(tempPath, target)
            tempPath = None
            self.dbCache = cache
            self.isLoaded = True
            self.logger.info(f"Aircraft database updated: {len(cache)} aircraft from {target}.")
            return True
        
        except Exception as e:
            self.logger.error(f"Failed to download the aircraft database: {e}")
            self._update = {**self._update, "error": f"The download failed: {e}"}
            return False

        finally:
            if tempPath is not None:
                try:
                    os.remove(tempPath)
                except OSError:
                    pass
            self._update = {**self._update, "finished_at": time.time()}
            self.isUpdating = False

    def UpdateStatus(self) -> Dict[str, Any]:
        """Whether a download is running, how far it has got, and how the last one ended."""
        return {"updating": self.isUpdating, **self._update}

    def Info(self) -> Optional[Dict[str, Any]]:
        """The database in use: aircraft held, and when its file was written. None before it loads."""
        if not self.isLoaded:
            return None
        try:
            updated_at = os.path.getmtime(self.activePath)
        except OSError:
            updated_at = None
        return {"rows": len(self.dbCache), "updated_at": updated_at}

    def LoadIntoMemory(self) -> bool:
        """Loads the active database file. Returns True if it loaded."""
        path = self.activePath
        self.logger.info(f"Loading aircraft database from {path}...")

        cache = self._parse(path)
        if cache is None:
            return False

        # One assignment, so a reader on another thread sees either the old
        # cache or the new one and never a half-built one.
        self.dbCache = cache
        self.isLoaded = True
        self.logger.info(f"Successfully loaded {len(cache)} aircraft records into memory.")
        return True

    def _parse(self, path: str) -> Optional[Dict[int, str]]:
        """Reads one database file into a new cache. None if it is unreadable."""
        if not os.path.exists(path):
            self.logger.error(f"Aircraft database not found at {path}. Types and registrations will be unknown.")
            return None

        try:
            with open(path, mode="r", encoding="utf-8", errors="replace", newline="") as dbFile:
                # OpenSky's original export quotes with ", its newer one with '.
                firstLine = dbFile.readline()
                quote = "'" if firstLine.lstrip().startswith("'") else '"'
                header = next(csv.reader([firstLine], quotechar=quote), [])
                columns = [name.strip().lower() for name in header]

                try:
                    hexIndex = columns.index(HEX_COLUMN)
                    regIndex = columns.index(REG_COLUMN)
                    typeIndex = columns.index(TYPE_COLUMN)
                except ValueError:
                    self.logger.error(f"{path} is missing one of the {HEX_COLUMN}/{REG_COLUMN}/{TYPE_COLUMN} columns.")
                    return None

                needed = max(hexIndex, regIndex, typeIndex)
                cache: Dict[int, str] = {}
                for row in csv.reader(dbFile, quotechar=quote):
                    if len(row) <= needed:
                        continue
                    try:
                        key = int(row[hexIndex].strip(), 16)
                    except ValueError:
                        continue
                    reg = row[regIndex].strip().replace(_FIELD_SEPARATOR, " ")
                    kind = row[typeIndex].strip().replace(_FIELD_SEPARATOR, " ")
                    if reg or kind:
                        cache[key] = f"{reg}{_FIELD_SEPARATOR}{kind}"
                return cache 
        except Exception as e:
            self.logger.error(f"Failed to load aircraft CSV {path}: {e}")
            return None

    def GetAircraftInfo(self, hexCode: str) -> Dict[str, str]:
        """{"type": ..., "reg": ...}, with UNKNOWN for anything we do not have."""
        try:
            key = int(hexCode.strip(), 16)
        except (AttributeError, ValueError):
            return {"type": UNKNOWN, "reg": UNKNOWN}

        packed = self.dbCache.get(key)
        if packed is None:
            return {"type": UNKNOWN, "reg": UNKNOWN}

        reg, _, kind = packed.partition(_FIELD_SEPARATOR)
        return {"type": kind or UNKNOWN, "reg": reg or UNKNOWN}
