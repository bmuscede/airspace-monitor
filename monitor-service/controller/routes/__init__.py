"""
The service's HTTP API, one router per area of the dashboard.

controller/api.py builds the FastAPI app and mounts every router in ROUTERS.
Each router is tagged with its area, so FastAPI's /docs page groups the
endpoints the same way:

    live.py       /api/flights, /api/state, /api/mode
    config.py     /api/config
    history.py    /api/history/*
    reference.py  /api/reference, /api/airlines/{icao}/logo
    maps.py       /api/map/tiles/{z}/{x}/{y}.png
    network.py    /api/wifi, /api/network/*
    splitflap.py  /api/splitflap/*
    system.py     /api/system/info, /api/git-pull, /api/update-db,
                  /api/restart-service, /api/shutdown
    logs.py       /api/logs, /api/logs/file

Request and response models live in controller/schemas/, one module per
area. Routes reach the running Controller through `ControllerDep` (deps.py).

Every endpoint here is built. One added to the contract ahead of its
implementation is marked "TODO: implement" until it is: if it returns data it
answers an empty value of its model, and an action, file or image answers 501
through `not_implemented()`, which the dashboard shows as "not in the service
yet".
"""
from controller.routes import config, history, live, logs, maps, network, reference, splitflap, system

ROUTERS = [
    live.router,
    config.router,
    history.router,
    reference.router,
    maps.router,
    network.router,
    splitflap.router,
    system.router,
    logs.router,
]
