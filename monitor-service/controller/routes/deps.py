from typing import TYPE_CHECKING, Annotated

from fastapi import Depends, HTTPException, Request

if TYPE_CHECKING:
    from controller.controller import Controller


def get_controller(request: Request) -> "Controller":
    """
    The running Controller, attached to the app by api.AttachController().

    Handed to routes as a dependency rather than read from a module global, so
    a test can serve the app with a stand-in controller and nothing else.
    """
    controller = getattr(request.app.state, "controller", None)
    if controller is None:
        # Only reachable if the app is served before Controller.Run() attaches
        # itself, which uvicorn's start order rules out in production.
        raise HTTPException(status_code=503, detail="The monitor service is still starting.")
    return controller


# Route signature shorthand: `def get_flights(controller: ControllerDep)`.
ControllerDep = Annotated["Controller", Depends(get_controller)]


def not_implemented(what: str) -> HTTPException:
    """
    The answer from an endpoint that is part of the contract but not built
    yet: 501, with a sentence the dashboard's error dialog shows as-is.

    Endpoints that return data answer an empty value of the right shape
    instead, so a page renders its empty state rather than an error; this is
    for actions, files and images, where an empty answer would look like
    success.
    """
    return HTTPException(status_code=501, detail=f"The monitor service does not {what} yet.")
