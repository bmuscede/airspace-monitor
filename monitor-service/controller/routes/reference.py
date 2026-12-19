import os
from functools import lru_cache
from typing import Dict

from fastapi import APIRouter, HTTPException, Path
from fastapi.responses import FileResponse

from controller.routes.deps import ControllerDep
from controller.schemas.reference import AirlineInfo, AirportInfo, ReferenceData, ResolvedAirport
from data.flightaware import LookupStatus
from utils.paths import LOGO_DIR

router = APIRouter(prefix="/api", tags=["reference"])

# Logos change only with a new checkout, and the URL names the airline.
LOGO_CACHE_SECONDS = 7 * 24 * 60 * 60


@lru_cache(maxsize=1)
def logo_files() -> Dict[str, str]:
    """
    Airline code -> its file in data/logos/, read once: the folder only
    changes with a new checkout. Keyed in capitals whatever the file's case.
    """
    try:
        return {name[:-4].upper(): name for name in os.listdir(LOGO_DIR) if name.lower().endswith(".png")}
    except OSError:
        return {}


def logo_url(code: str):
    return f"/api/airlines/{code}/logo" if code in logo_files() else None


@router.get("/reference")
def get_reference(controller: ControllerDep) -> ReferenceData:
    """Airline names and logo URLs, airport cities and names, and aircraft type names, by code."""
    store = controller.referenceStore
    return ReferenceData(
        airlines={
            code: AirlineInfo(name=airline.display_name, logo_url=logo_url(code))
            for code, airline in store.Airlines().items()
            if airline.display_name
        },
        airports={
            code: AirportInfo(icao=airport.icao, iata=airport.iata, city=airport.city, name=airport.name)
            for code, airport in store.Airports().items()
        },
        aircraft_types={
            code: aircraft_type.display_name
            for code, aircraft_type in store.AircraftTypes().items()
            if aircraft_type.display_name
        },
    )

@router.get("/reference/airports/{icao}")
def resolve_airport(controller: ControllerDep, icao: str = Path(pattern=r"^[A-Za-z0-9]{4}$")) -> ResolvedAirport:
    """
    An airport by ICAO code, for the home airport setting: from what routes
    have named, or asked of FlightAware when no route has named it yet.
    """
    icao = icao.upper()
    result = controller.ResolveAirport(icao)
    if result.status is LookupStatus.NOT_FOUND:
        raise HTTPException(status_code=404, detail=f"FlightAware does not know an airport {icao}.")
    if result.status is LookupStatus.ERROR:
        raise HTTPException(
            status_code=503,
            detail=f"{icao} has not been seen in a route yet, and FlightAware could not be asked (no API key, or no answer).",
        )
    airport = result.record
    return ResolvedAirport(code=airport.code, icao=airport.icao, iata=airport.iata, city=airport.city, name=airport.name)

@router.get("/airlines/{icao}/logo")
def get_airline_logo(icao: str = Path(pattern=r"^[A-Za-z0-9]{2,4}$")):
    """An airline's mark as a PNG, from data/logos/."""
    code = icao.upper()
    filename = logo_files().get(code)
    if filename is None:
        # The dashboard draws the plane icon when this fails.
        raise HTTPException(status_code=404, detail=f"No logo for {code}.")
    return FileResponse(
        os.path.join(LOGO_DIR, filename),
        media_type="image/png",
        headers={"Cache-Control": f"public, max-age={LOGO_CACHE_SECONDS}"},
    )
