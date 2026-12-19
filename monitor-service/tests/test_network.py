r"""
The network link and scan, from faked `ip` and `wpa_cli` output.

The output below is what those tools print on a Pi; the runner answers per
command and records what was run.
"""
import pytest
from fastapi.testclient import TestClient

from controller import api
from data.network import SCAN_INTERVAL_SECONDS, NetworkStatus, decode_ssid

ROUTE_WIFI = "1.1.1.1 via 192.168.1.1 dev wlan0 src 192.168.1.42 uid 0 \n    cache \n"
ROUTE_WIRED = "1.1.1.1 via 10.0.0.1 dev eth0 src 10.0.0.7 uid 0 \n    cache \n"
STATUS = """bssid=a0:b1:c2:d3:e4:f5
freq=5180
ssid=Muscedere\\xe2\\x80\\x99s Wi-Fi
id=0
mode=station
pairwise_cipher=CCMP
key_mgmt=WPA2-PSK
wpa_state=COMPLETED
ip_address=192.168.1.42
"""
SIGNAL = "RSSI=-52\nLINKSPEED=433\nNOISE=9999\nFREQUENCY=5180\n"
SCAN = """bssid / frequency / signal level / flags / ssid
a0:b1:c2:d3:e4:f5\t5180\t-52\t[WPA2-PSK-CCMP][ESS]\tMuscedere\\xe2\\x80\\x99s Wi-Fi
a0:b1:c2:d3:e4:f6\t2412\t-61\t[WPA2-PSK-CCMP][ESS]\tMuscedere\\xe2\\x80\\x99s Wi-Fi
11:22:33:44:55:66\t2437\t-80\t[WPA2-PSK-CCMP][ESS]\tNeighbour
77:88:99:aa:bb:cc\t2462\t-40\t[ESS]\t
dd:ee:ff:00:11:22\t2412\t-70\t[WPA2-PSK-CCMP][ESS]\tCoffee Shop
"""


class Clock:
    def __init__(self):
        self.now = 1000.0

    def __call__(self):
        return self.now


def runner(answers):
    calls = []

    def run(command):
        calls.append(" ".join(command))
        for prefix, output in answers.items():
            if " ".join(command).startswith(prefix):
                return output
        return None

    return run, calls


def status(answers, clock=None):
    run, calls = runner(answers)
    return NetworkStatus(run=run, clock=clock or Clock(), hostname=lambda: "airspace-monitor"), calls


def test_on_wifi_the_link_names_the_network_and_its_signal():
    network, _ = status({"ip -4 route": ROUTE_WIFI, "wpa_cli -i wlan0 status": STATUS, "wpa_cli -i wlan0 signal_poll": SIGNAL})
    assert network.Link() == {
        "interface": "wlan0", "ssid": "Muscedere\u2019s Wi-Fi", "signal_dbm": -52, "ip_address": "192.168.1.42",
        "hostname": "airspace-monitor",
    }


def test_a_wired_pi_reports_its_interface_and_no_network_name():
    network, calls = status({"ip -4 route": ROUTE_WIRED, "wpa_cli": STATUS})
    link = network.Link()
    assert (link["interface"], link["ip_address"], link["ssid"]) == ("eth0", "10.0.0.7", None)
    assert not any(call.startswith("wpa_cli") for call in calls)


def test_wifi_that_is_not_associated_has_no_network():
    network, _ = status({"wpa_cli -i wlan0 status": "wpa_state=SCANNING\n"})
    link = network.Link()
    assert (link["interface"], link["ssid"], link["ip_address"]) == ("wlan0", None, None)


def test_without_the_tools_the_link_is_just_the_hostname():
    network, _ = status({})
    assert network.Link() == {"interface": "wlan0", "ssid": None, "signal_dbm": None, "ip_address": None,
                              "hostname": "airspace-monitor"}


def test_the_scan_lists_each_name_once_strongest_first_without_hidden_ones():
    network, _ = status({"wpa_cli -i wlan0 scan_results": SCAN})
    assert network.Visible() == [
        {"ssid": "Muscedere\u2019s Wi-Fi", "signal_dbm": -52},
        {"ssid": "Coffee Shop", "signal_dbm": -70},
        {"ssid": "Neighbour", "signal_dbm": -80},
    ]


def test_a_new_scan_is_asked_for_at_most_once_a_minute():
    clock = Clock()
    network, calls = status({"wpa_cli -i wlan0 scan_results": SCAN}, clock)
    network.Visible()
    network.Visible()
    clock.now += SCAN_INTERVAL_SECONDS
    network.Visible()
    assert calls.count("wpa_cli -i wlan0 scan") == 2


@pytest.mark.parametrize("printed,ssid", [
    ("Plain", "Plain"),
    ("Caf\\xc3\\xa9", "Café"),
    ('Say \\"hi\\"', 'Say "hi"'),
    ("back\\\\slash", "back\\slash"),
])
def test_wpa_cli_escapes_are_undone(printed, ssid):
    assert decode_ssid(printed) == ssid


def test_the_routes_serve_the_link_and_scan():
    network, _ = status({"ip -4 route": ROUTE_WIFI, "wpa_cli -i wlan0 status": STATUS,
                         "wpa_cli -i wlan0 signal_poll": SIGNAL, "wpa_cli -i wlan0 scan_results": SCAN})

    class Controller:
        pass

    controller = Controller()
    controller.network = network
    api.AttachController(controller)
    try:
        client = TestClient(api.app)
        assert client.get("/api/network/link").json()["ssid"] == "Muscedere\u2019s Wi-Fi"
        assert [n["ssid"] for n in client.get("/api/network/scan").json()][:1] == ["Muscedere\u2019s Wi-Fi"]
    finally:
        del api.app.state.controller
