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
