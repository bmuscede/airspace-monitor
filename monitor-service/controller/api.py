"""
The FastAPI application the dashboard talks to.

This module only assembles the app: CORS, the shutdown hook, and the routers in
controller/routes/, one per area of the dashboard. The endpoints themselves
live in those routers. Controller.Run() attaches the running Controller with
AttachController() before uvicorn starts; routes reach it through the
`ControllerDep` dependency.
"""
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from starlette.concurrency import run_in_threadpool

from controller.routes import ROUTERS


@asynccontextmanager
async def lifespan(app: FastAPI):
    """
    Secondary shutdown hook.

    SIGTERM/SIGINT are the primary route; this catches the case where uvicorn
    is torn down without a signal reaching our handler. Shutdown() is
    idempotent, so overlapping routes are harmless. It blocks waiting for the
    hardware thread to flush, so run it off the event loop.
    """
    yield
    controller = getattr(app.state, "controller", None)
    if controller is not None:
        await run_in_threadpool(controller.Shutdown)


app = FastAPI(title="Airspace Monitor Service API", lifespan=lifespan)

# Allow the React dashboard (Vite dev server) to make requests.
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

for router in ROUTERS:
    app.include_router(router)


def AttachController(controller) -> None:
    """Hands the routes the running Controller. Called once, by Controller.Run()."""
    app.state.controller = controller
