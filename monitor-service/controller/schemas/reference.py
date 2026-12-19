"""
Wire shapes for the names behind the codes in flights and contacts
(/api/reference). Mirrors the Reference section of
monitor-dashboard/src/api/types.ts.
"""
from typing import Dict, Optional

from pydantic import BaseModel


class AirlineInfo(BaseModel):
    # In the airline's own casing: "Air Canada", not "AIR CANADA".
    name: str
    # Where the dashboard fetches the mark, or null when none is on file.
    logo_url: Optional[str] = None


class AirportInfo(BaseModel):
    icao: Optional[str] = None
    iata: Optional[str] = None
    city: Optional[str] = None
    name: Optional[str] = None


class ResolvedAirport(AirportInfo):
    """An airport looked up by ICAO code, with the code contacts carry for it."""
    code: str


class ReferenceData(BaseModel):
    # By ICAO airline designator: ACA, JZA, WJA.
    airlines: Dict[str, AirlineInfo] = {}
    # By the code contacts carry: IATA (YOW), or ICAO where there is none (CNP3).
    airports: Dict[str, AirportInfo] = {}
    # By ICAO type designator: B789 -> "Boeing 787-9".
    aircraft_types: Dict[str, str] = {}
