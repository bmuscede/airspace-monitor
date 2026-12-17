from fastapi import APIRouter

from controller.routes.deps import not_implemented
from utils.logs import GetLogger, GetLiveLogPath

router = APIRouter(prefix="/api", tags=["logs"])

logger = GetLogger("API")


@router.get("/logs")
def get_logs():
    """
    Returns the most recent log entries from the live (tmpfs) log.
    Reads the tail of the log file and returns the last 200 lines.
    """
    log_file = GetLiveLogPath()
    try:
        with open(log_file, 'r') as f:
            lines = f.readlines()

        recent = lines[-200:]
        entries = []
        for i, line in enumerate(recent):
            line = line.strip()
            if not line:
                continue

            # Parse log format: "2025-07-04 12:00:01 [INFO] [Controller] Message"
            parts = line.split(" ", 4)
            if len(parts) >= 5:
                timestamp = f"{parts[0]} {parts[1]}"
                level = parts[2].strip("[]")
                source = parts[3].strip("[]")
                message = parts[4]
            else:
                timestamp = ""
                level = "INFO"
                source = "system"
                message = line

            entries.append({
                "id": i,
                "timestamp": timestamp,
                "level": level,
                "message": message,
                "source": source,
            })

        return entries

    except FileNotFoundError:
        return []
    except Exception as e:
        logger.error(f"Error reading logs: {e}")
        return []

@router.get("/logs/file")
def get_log_file():
    """The whole live log file as text/plain, for download."""
    # TODO: implement.
    raise not_implemented("serve the log file")
