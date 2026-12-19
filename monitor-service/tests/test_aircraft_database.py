"""
AircraftDatabase: hex -> registration and type, from the OpenSky CSV.

Most tests use small CSVs in tmp_path. One reads the real bundled file, since
the bug that started this was the service looking for it in the wrong place.
"""

import os

import pytest

from data import aircraft_database
from data.aircraft_database import AircraftDatabase
from models import UNKNOWN
from utils import paths

HEADER = ('"icao24","registration","manufacturericao","manufacturername","model","typecode",'
          '"serialnumber","linenumber","icaoaircrafttype","operator"\n')


def opensky_row(hex_code, reg, typecode):
    return f'"{hex_code}","{reg}","BOEING","Boeing","787-9","{typecode}","1","","L2J",""\n'


def write_db(path, rows, header=HEADER):
    path.write_text(header + "".join(rows), encoding="utf-8")
    return str(path)


# --- where the database lives ---------------------------------------------

def test_the_bundled_database_is_in_the_shared_data_directory():
    assert os.path.dirname(paths.AIRCRAFT_DB_PATH) == paths.DATA_DIR
    assert os.path.basename(paths.DATA_DIR) == "data"
    # The shared data/ at the top of the repository, not the Python package
    # monitor-service/data/ that the old path pointed into.
    assert os.path.dirname(paths.DATA_DIR) == paths.REPO_ROOT
    assert os.path.isfile(paths.AIRCRAFT_DB_PATH)


def test_the_bundled_database_actually_loads():
    db = AircraftDatabase(paths.AIRCRAFT_DB_PATH)

    assert db.isLoaded is True
    assert len(db.dbCache) > 100_000
    info = db.GetAircraftInfo("aa3487")
    assert info == {"type": "BE36", "reg": "N757F"}


def test_every_data_path_points_into_the_shared_directory():
    for name in ("AIRCRAFT_DB_UPDATE_PATH", "HISTORY_DB_PATH", "AIRCRAFT_COLOURS_PATH",
                 "FONT_BOLD_PATH", "LOGO_DIR", "WEATHER_MONO_DIR"):
        assert getattr(paths, name).startswith(paths.DATA_DIR + os.sep), name


# --- lookups ----------------------------------------------------------------

def test_lookups_ignore_case_and_whitespace(tmp_path):
    db = AircraftDatabase(write_db(tmp_path / "db.csv", [opensky_row("c05f1a", "C-FRSA", "B789")]))

    assert db.GetAircraftInfo(" C05F1A ") == {"type": "B789", "reg": "C-FRSA"}


def test_blank_fields_come_back_unknown(tmp_path):
    db = AircraftDatabase(write_db(tmp_path / "db.csv", [
        opensky_row("aaaaaa", "N1", ""),
        opensky_row("bbbbbb", "", "C172"),
    ]))

    assert db.GetAircraftInfo("aaaaaa") == {"type": UNKNOWN, "reg": "N1"}
    assert db.GetAircraftInfo("bbbbbb") == {"type": "C172", "reg": UNKNOWN}


def test_unknown_and_malformed_hexes_come_back_unknown(tmp_path):
    db = AircraftDatabase(write_db(tmp_path / "db.csv", [opensky_row("c05f1a", "C-FRSA", "B789")]))

    for hex_code in ("ffffff", "", "not-hex", "~c05f1a"):
        assert db.GetAircraftInfo(hex_code) == {"type": UNKNOWN, "reg": UNKNOWN}


def test_rows_with_nothing_useful_are_not_kept(tmp_path):
    db = AircraftDatabase(write_db(tmp_path / "db.csv", [
        opensky_row("aaaaaa", "", ""),
        opensky_row("bbbbbb", "N1", "C172"),
    ]))

    assert len(db.dbCache) == 1


def test_the_newer_single_quoted_export_also_loads(tmp_path):
    header = "'icao24','timestamp','registration','typecode','model'\n"
    rows = ["'c05f1a','2024-01-01','C-FRSA','B789','787-9 Dreamliner, long range'\n"]

    db = AircraftDatabase(write_db(tmp_path / "db.csv", rows, header=header))

    assert db.GetAircraftInfo("c05f1a") == {"type": "B789", "reg": "C-FRSA"}


def test_a_file_without_the_columns_is_refused(tmp_path):
    db = AircraftDatabase(write_db(tmp_path / "db.csv", ["a,b\n"], header="x,y\n"))

    assert db.isLoaded is False
    assert db.dbCache == {}


def test_a_missing_file_leaves_lookups_unknown(tmp_path):
    db = AircraftDatabase(str(tmp_path / "missing.csv"))

    assert db.isLoaded is False
    assert db.GetAircraftInfo("c05f1a") == {"type": UNKNOWN, "reg": UNKNOWN}


def test_a_downloaded_copy_is_preferred_over_the_bundled_file(tmp_path):
    bundled = write_db(tmp_path / "bundled.csv", [opensky_row("c05f1a", "C-OLD", "B788")])
    update = write_db(tmp_path / "update.csv", [opensky_row("c05f1a", "C-FRSA", "B789")])

    db = AircraftDatabase(bundled, updatePath=update)

    assert db.GetAircraftInfo("c05f1a")["reg"] == "C-FRSA"


def test_background_loading_finishes(tmp_path):
    db = AircraftDatabase(write_db(tmp_path / "db.csv", [opensky_row("c05f1a", "C-FRSA", "B789")]),
                          background=True)

    for _ in range(200):
        if db.isLoaded:
            break
        import time
        time.sleep(0.01)
    assert db.GetAircraftInfo("c05f1a")["reg"] == "C-FRSA"


# --- "Update DB" --------------------------------------------------------------

class FakeDownload:
    def __init__(self, body, status=200, length=True):
        self.body = body.encode("utf-8")
        self.status = status
        # Servers usually say how big the file is; progress needs it.
        self.headers = {"Content-Length": str(len(self.body))} if length else {}

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        return False

    def raise_for_status(self):
        if self.status >= 400:
            raise aircraft_database.requests.HTTPError(f"{self.status}")

    def iter_content(self, chunk_size=1):
        for i in range(0, len(self.body), chunk_size):
            yield self.body[i:i + chunk_size]


@pytest.fixture
def small_minimum(monkeypatch):
    monkeypatch.setattr(aircraft_database, "MIN_VALID_ROWS", 2)


def test_a_good_download_is_saved_beside_the_bundled_file_and_used(tmp_path, monkeypatch, small_minimum):
    bundled = write_db(tmp_path / "bundled.csv", [opensky_row("c05f1a", "C-OLD", "B788")])
    update = tmp_path / "update.csv"
    body = HEADER + opensky_row("c05f1a", "C-FRSA", "B789") + opensky_row("c0ffee", "C-GXYZ", "C172")
    monkeypatch.setattr(aircraft_database.requests, "get", lambda *a, **k: FakeDownload(body))
    db = AircraftDatabase(bundled, updatePath=str(update))

    assert db.DownloadDatabase() is True

    assert db.GetAircraftInfo("c05f1a")["reg"] == "C-FRSA"
    assert update.exists()
    # The bundled file, which git tracks, is untouched.
    assert "C-OLD" in (tmp_path / "bundled.csv").read_text()


def test_an_error_page_does_not_replace_a_working_database(tmp_path, monkeypatch, small_minimum):
    bundled = write_db(tmp_path / "bundled.csv", [opensky_row("c05f1a", "C-FRSA", "B789")])
    update = tmp_path / "update.csv"
    monkeypatch.setattr(aircraft_database.requests, "get",
                        lambda *a, **k: FakeDownload("<html>Moved</html>"))
    db = AircraftDatabase(bundled, updatePath=str(update))

    assert db.DownloadDatabase() is False

    assert db.GetAircraftInfo("c05f1a")["reg"] == "C-FRSA"
    assert not update.exists()
    assert [p.name for p in tmp_path.iterdir() if p.name.startswith(".aircraft_db.")] == []


def test_a_failed_download_does_not_replace_a_working_database(tmp_path, monkeypatch):
    bundled = write_db(tmp_path / "bundled.csv", [opensky_row("c05f1a", "C-FRSA", "B789")])
    update = tmp_path / "update.csv"
    monkeypatch.setattr(aircraft_database.requests, "get", lambda *a, **k: FakeDownload("", status=404))
    db = AircraftDatabase(bundled, updatePath=str(update))

    assert db.DownloadDatabase() is False

    assert db.GetAircraftInfo("c05f1a")["reg"] == "C-FRSA"
    assert db.isUpdating is False
    assert not update.exists()


# --- Progress, for GET /api/update-db -----------------------------------------

def test_a_download_reports_its_progress_and_how_it_ended(tmp_path, monkeypatch, small_minimum):
    bundled = write_db(tmp_path / "bundled.csv", [opensky_row("c05f1a", "C-OLD", "B788")])
    body = HEADER + opensky_row("c05f1a", "C-FRSA", "B789") + opensky_row("c0ffee", "C-GXYZ", "C172")
    seen = []

    class Watched(FakeDownload):
        def iter_content(self, chunk_size=1):
            for chunk in super().iter_content(chunk_size=max(1, len(self.body) // 4)):
                seen.append(db.UpdateStatus())
                yield chunk

    monkeypatch.setattr(aircraft_database.requests, "get", lambda *a, **k: Watched(body))
    db = AircraftDatabase(bundled, updatePath=str(tmp_path / "update.csv"))
    assert db.UpdateStatus() == {"updating": False, "progress": None, "started_at": None, "finished_at": None, "error": None}

    assert db.DownloadDatabase() is True

    assert all(status["updating"] for status in seen)
    assert seen[0]["progress"] is None and 0 < seen[-1]["progress"] < 1
    final = db.UpdateStatus()
    assert final["updating"] is False and final["progress"] == 1.0 and final["error"] is None
    assert final["finished_at"] >= final["started_at"]
    assert db.Info()["rows"] == 2


def test_a_failed_download_says_why(tmp_path, monkeypatch, small_minimum):
    bundled = write_db(tmp_path / "bundled.csv", [opensky_row("c05f1a", "C-FRSA", "B789")])
    monkeypatch.setattr(aircraft_database.requests, "get", lambda *a, **k: FakeDownload("<html>Moved</html>", length=False))
    db = AircraftDatabase(bundled, updatePath=str(tmp_path / "update.csv"))

    db.DownloadDatabase()

    status = db.UpdateStatus()
    assert status["updating"] is False
    assert status["progress"] is None
    assert "not a usable aircraft database" in status["error"]
