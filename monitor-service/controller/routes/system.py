import subprocess

from fastapi import APIRouter, BackgroundTasks

from controller.routes.deps import ControllerDep
from controller.schemas.system import AircraftDbUpdate, SystemInfo
from utils.logs import GetLogger

router = APIRouter(prefix="/api", tags=["system"])

logger = GetLogger("API")


@router.get("/system/info")
def get_system_info(controller: ControllerDep) -> SystemInfo:
    """
    The running code's commit and branch (read when the service started, so a
    pull shows only after the restart that applies it), when the service
    started, the aircraft database in use, and the live log and history.db
    sizes.
    """
    return controller.GetSystemInfo()

@router.post("/git-pull")
def git_pull():
    """Executes a git pull to update the codebase on the Pi."""
    logger.info("Executing git pull...")
    try:
        result = subprocess.run(
            ["git", "pull"],
            cwd="/opt/airspace-monitor",
            capture_output=True,
            text=True,
            timeout=30,
        )
        output = result.stdout.strip() or result.stderr.strip()
        logger.info(f"git pull result: {output}")
        return {"status": "success" if result.returncode == 0 else "error", "output": output}
    except subprocess.TimeoutExpired:
        logger.error("git pull timed out.")
        return {"status": "error", "output": "Command timed out."}
    except Exception as e:
        logger.error(f"git pull failed: {e}")
        return {"status": "error", "output": str(e)}

@router.post("/update-db")
def update_aircraft_db(background_tasks: BackgroundTasks, controller: ControllerDep):
    """
    Triggers a background download of the latest OpenSky aircraft database.
    Uses FastAPI's BackgroundTasks so the HTTP response returns immediately.
    """
    if controller.aircraftDB.isUpdating:
        return {"status": "already_updating"}

    background_tasks.add_task(controller.aircraftDB.DownloadDatabase)
    logger.info("Aircraft database update started in background.")
    return {"status": "started"}

@router.get("/update-db")
def get_aircraft_db_update(controller: ControllerDep) -> AircraftDbUpdate:
    """Progress of the download POST /api/update-db started, and how the last one ended."""
    return controller.aircraftDB.UpdateStatus()

@router.post("/restart-service")
def restart_service():
    """Restarts the airspace-monitor systemd service."""
    logger.info("Restarting airspace-monitor service...")
    try:
        # systemctl restart sends SIGTERM, which Controller._install_signal_handlers
        # routes into the same clean shutdown path as /api/shutdown, so open
        # contacts are flushed before the process goes away.
        result = subprocess.run(
            ["systemctl", "restart", "airspace-monitor-service"],
            capture_output=True,
            text=True,
            timeout=15,
        )
        return {"status": "success" if result.returncode == 0 else "error"}
    except Exception as e:
        logger.error(f"Service restart failed: {e}")
        return {"status": "error", "output": str(e)}

@router.post("/shutdown")
def shutdown(controller: ControllerDep):
    """
    Gracefully shuts down the controller's hardware loop.

    Blocks until the hardware thread has flushed open contacts and closed the
    database, so the caller knows the write actually happened.
    """
    controller.Shutdown()
    return {"status": "shutting_down"}
