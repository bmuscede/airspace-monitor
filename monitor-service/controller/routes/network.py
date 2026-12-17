from fastapi import APIRouter
from pydantic import BaseModel

from controller.routes.deps import ControllerDep

router = APIRouter(prefix="/api/wifi", tags=["network"])


class WifiAddRequest(BaseModel):
    ssid: str
    password: str


@router.get("")
def get_wifi_networks(controller: ControllerDep):
    """Lists all Wi-Fi networks configured in wpa_supplicant."""
    return controller.configManager.GetWifiNetworks()

@router.post("")
def add_wifi_network(req: WifiAddRequest, controller: ControllerDep):
    """Adds a new Wi-Fi network to wpa_supplicant."""
    success = controller.configManager.AddWifiNetwork(req.ssid, req.password)
    return {"status": "added" if success else "error", "ssid": req.ssid}

@router.delete("/{ssid}")
def remove_wifi_network(ssid: str, controller: ControllerDep):
    """Removes a Wi-Fi network from wpa_supplicant by SSID."""
    success = controller.configManager.RemoveWifiNetwork(ssid)
    return {"status": "removed" if success else "error", "ssid": ssid}
