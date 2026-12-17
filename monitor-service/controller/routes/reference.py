from fastapi import APIRouter, Path

from controller.routes.deps import not_implemented
from controller.schemas.reference import ReferenceData

router = APIRouter(prefix="/api", tags=["reference"])


@router.get("/reference")
def get_reference() -> ReferenceData:
    """Airline names and logo URLs, airport cities and names, and aircraft type names, by code."""
    # TODO: implement (empty until then).
    return ReferenceData()

@router.get("/airlines/{icao}/logo")
def get_airline_logo(icao: str = Path(pattern=r"^[A-Za-z0-9]{2,4}$")):
    """An airline's mark as a PNG, from data/logos/."""
    # TODO: implement. The dashboard draws the plane icon when this fails.
    raise not_implemented("serve airline logos")
