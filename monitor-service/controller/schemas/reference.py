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
    city: str
    name: str


class ReferenceData(BaseModel):
    # By ICAO airline designator: ACA, JZA, WJA.
    airlines: Dict[str, AirlineInfo] = {}
    # By IATA airport code: YOW, YYZ, FRA.
    airports: Dict[str, AirportInfo] = {}
    # By ICAO type designator: B789 -> "Boeing 787-9".
    aircraft_types: Dict[str, str] = {}
