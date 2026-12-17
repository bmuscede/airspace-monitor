"""
The service's HTTP API, one router per area of the dashboard.

controller/api.py builds the FastAPI app and mounts every router in ROUTERS.
Each router is tagged with its area, so FastAPI's /docs page groups the
endpoints the same way:

    live.py     /api/flights, /api/state, /api/mode
    config.py   /api/config
    history.py  /api/history/*
    network.py  /api/wifi
    system.py   /api/git-pull, /api/update-db, /api/restart-service, /api/shutdown
    logs.py     /api/logs

Routes reach the running Controller through `ControllerDep` (deps.py).
"""
from controller.routes import config, history, live, logs, network, system

ROUTERS = [
    live.router,
    config.router,
    history.router,
    network.router,
    system.router,
    logs.router,
]
