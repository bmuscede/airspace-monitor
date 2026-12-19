from typing import List

from fastapi import APIRouter
from pydantic import BaseModel

from controller.routes.deps import ControllerDep
from controller.schemas.network import NetworkLink, VisibleNetwork

router = APIRouter(prefix="/api", tags=["network"])


class WifiAddRequest(BaseModel):
    ssid: str
    password: str


@router.get("/wifi")
def get_wifi_networks(controller: ControllerDep):
    """Lists all Wi-Fi networks configured in wpa_supplicant."""
    return controller.configManager.GetWifiNetworks()

@router.post("/wifi")
def add_wifi_network(req: WifiAddRequest, controller: ControllerDep):
    """Adds a new Wi-Fi network to wpa_supplicant."""
    success = controller.configManager.AddWifiNetwork(req.ssid, req.password)
    return {"status": "added" if success else "error", "ssid": req.ssid}

@router.delete("/wifi/{ssid}")
def remove_wifi_network(ssid: str, controller: ControllerDep):
    """Removes a Wi-Fi network from wpa_supplicant by SSID."""
    success = controller.configManager.RemoveWifiNetwork(ssid)
    return {"status": "removed" if success else "error", "ssid": ssid}

@router.get("/network/link")
def get_network_link(controller: ControllerDep) -> NetworkLink:
    """
    The interface traffic leaves by and its address, the hostname, and on
    Wi-Fi the network and its signal (from `ip route` and `wpa_cli`).
    """
    return controller.network.Link()

@router.get("/network/scan")
def get_visible_networks(controller: ControllerDep) -> List[VisibleNetwork]:
    """The networks the last scan heard, strongest first; a new scan is asked for at most once a minute."""
    return controller.network.Visible()
