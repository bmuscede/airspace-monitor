"""
Wire shapes for the Pi's network link (/api/network/*). Mirrors the Network
section of monitor-dashboard/src/api/types.ts.
"""
from typing import Optional

from pydantic import BaseModel


class NetworkLink(BaseModel):
    """What the Pi is connected to right now."""
    # The interface traffic leaves by: wlan0, or eth0 on a wired Pi.
    interface: str = "wlan0"
    # The associated network, or null when not associated.
    ssid: Optional[str] = None
    signal_dbm: Optional[int] = None
    ip_address: Optional[str] = None
    hostname: Optional[str] = None


class VisibleNetwork(BaseModel):
    """A network the last scan heard."""
    ssid: str
    signal_dbm: Optional[int] = None
