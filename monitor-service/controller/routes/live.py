from fastapi import APIRouter

from controller.routes.deps import ControllerDep

router = APIRouter(prefix="/api", tags=["live"])


@router.get("/flights")
def get_flights(controller: ControllerDep):
    """Returns all aircraft currently within radar range."""
    return controller.GetAircraft()

@router.get("/state")
def get_state(controller: ControllerDep):
    """Returns a snapshot of the full system state."""
    return controller.GetState()

@router.post("/mode")
def toggle_mode(controller: ControllerDep):
    """Toggles between E-Ink and Split-Flap display modes."""
    new_mode = controller.ToggleDisplayMode()
    return {"mode": new_mode}
