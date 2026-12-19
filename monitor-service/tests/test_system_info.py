"""Settings > System: the running code's version, the live log download, and system info."""
import os
import subprocess

import pytest
from fastapi.testclient import TestClient

from controller import api
from controller.controller import Controller
from controller.routes import logs as log_routes
from utils import logs
from utils.version import ReadCodeVersion


@pytest.fixture
def client():
    yield TestClient(api.app)
    if hasattr(api.app.state, "controller"):
        del api.app.state.controller


def git(repo, *args):
    subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True)


def test_the_code_version_comes_from_the_checkout(tmp_path):
    git(tmp_path, "init", "-q", "-b", "main")
    (tmp_path / "file").write_text("x")
    git(tmp_path, "add", "file")
    git(tmp_path, "-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "-m", "one")

    version = ReadCodeVersion(str(tmp_path))

    expected = subprocess.run(["git", "-C", str(tmp_path), "rev-parse", "--short", "HEAD"],
                              capture_output=True, text=True).stdout.strip()
    assert version["commit"] == expected
    assert version["branch"] == "main"
    assert version["committed_at"] > 0

    git(tmp_path, "checkout", "-q", "--detach")
    assert ReadCodeVersion(str(tmp_path))["branch"] is None


def test_no_checkout_means_no_version(tmp_path):
    assert ReadCodeVersion(str(tmp_path)) is None


def test_the_live_log_files_come_oldest_first(tmp_path, monkeypatch):
    path = tmp_path / "live.log"
    monkeypatch.setattr(logs, "_live_log_path", str(path))
    for name, text in [("live.log.2", "oldest\n"), ("live.log.1", "older\n"), ("live.log", "newest\n")]:
        (tmp_path / name).write_text(text)
    assert [os.path.basename(p) for p in logs.GetLiveLogFiles()] == ["live.log.2", "live.log.1", "live.log"]


def test_the_log_download_is_every_file_in_order(client, tmp_path, monkeypatch):
    files = []
    for name, text in [("live.log.1", "older\n"), ("live.log", "newest\n")]:
        (tmp_path / name).write_text(text)
        files.append(str(tmp_path / name))
    monkeypatch.setattr(log_routes, "GetLiveLogFiles", lambda: files)

    response = client.get("/api/logs/file")

    assert response.status_code == 200
    assert response.text == "older\nnewest\n"
    assert response.headers["content-type"].startswith("text/plain")
    assert 'attachment; filename="airspace-monitor-' in response.headers["content-disposition"]

    monkeypatch.setattr(log_routes, "GetLiveLogFiles", lambda: [])
    assert client.get("/api/logs/file").status_code == 404


def test_system_info_adds_up_the_files(client, tmp_path, monkeypatch):
    from controller import controller as controller_module

    log = tmp_path / "live.log"
    log.write_bytes(b"x" * 300)
    database = tmp_path / "history.db"
    database.write_bytes(b"y" * 1000)
    (tmp_path / "history.db-wal").write_bytes(b"z" * 24)
    monkeypatch.setattr(controller_module, "GetLiveLogFiles", lambda: [str(log)])
    monkeypatch.setattr(controller_module, "HISTORY_DB_PATH", str(database))

    controller = Controller.__new__(Controller)
    controller.startedAt = 1_766_000_000.0
    controller.codeVersion = {"commit": "abc1234", "branch": "main", "committed_at": 1_765_000_000.0}
    controller.aircraftDB = type("DB", (), {"Info": lambda self: {"rows": 512000, "updated_at": 1_764_000_000.0}})()
    api.AttachController(controller)

    body = client.get("/api/system/info").json()

    assert body == {
        "version": {"commit": "abc1234", "branch": "main", "committed_at": 1_765_000_000.0},
        "started_at": 1_766_000_000.0,
        "aircraft_db": {"rows": 512000, "updated_at": 1_764_000_000.0},
        "live_log_bytes": 300,
        "history_db_bytes": 1024,
    }
