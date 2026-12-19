"""
What the Pi is connected to, and which networks it can hear.

Read from the tools the image already has: `ip` for the route out and its
address, and `wpa_cli` (which the service already uses to apply Wi-Fi
changes) for the associated network, its signal and the last scan. Anything a
tool will not say stays None; nothing here raises, because a page asking
about the network must never take the service down with it.
"""
import re
import socket
import subprocess
import threading
import time
from typing import Callable, Dict, List, Optional, Sequence

from utils.logs import GetLogger

WIFI_INTERFACE = "wlan0"
COMMAND_TIMEOUT_SECONDS = 5

# A fresh scan is asked for at most this often. Results arrive a few seconds
# after the request, so each answer is the scan before.
SCAN_INTERVAL_SECONDS = 60

# Runs a command and returns its output, or None when it cannot be run or fails.
Runner = Callable[[Sequence[str]], Optional[str]]


def run_command(command: Sequence[str]) -> Optional[str]:
    try:
        result = subprocess.run(list(command), capture_output=True, text=True, timeout=COMMAND_TIMEOUT_SECONDS)
    except (OSError, subprocess.SubprocessError):
        return None
    return result.stdout if result.returncode == 0 else None


def _key_values(text: str) -> Dict[str, str]:
    """`key=value` lines, as wpa_cli prints them."""
    pairs = {}
    for line in text.splitlines():
        key, separator, value = line.partition("=")
        if separator:
            pairs[key.strip()] = value.strip()
    return pairs


def decode_ssid(text: str) -> str:
    r"""wpa_cli prints bytes outside printable ASCII as \xNN (and a backslash as \\): put them back."""
    raw = bytearray()
    index = 0
    while index < len(text):
        if text.startswith("\\x", index) and re.fullmatch(r"[0-9a-fA-F]{2}", text[index + 2:index + 4] or ""):
            raw.append(int(text[index + 2:index + 4], 16))
            index += 4
        elif text.startswith("\\\\", index) or text.startswith('\\"', index):
            raw.append(ord(text[index + 1]))
            index += 2
        else:
            raw.extend(text[index].encode("utf-8"))
            index += 1
    return raw.decode("utf-8", errors="replace")


class NetworkStatus:
    def __init__(self, run: Runner = run_command, clock: Callable[[], float] = time.monotonic,
                 hostname: Callable[[], str] = socket.gethostname, logger=None):
        self.logger = logger if logger is not None else GetLogger("Network")
        self._run = run
        self._clock = clock
        self._hostname = hostname
        self._last_scan_request: Optional[float] = None
        self._lock = threading.Lock()

    def Link(self) -> Dict[str, object]:
        """
        The interface traffic leaves by and its address, plus the network and
        signal when that interface is Wi-Fi. A wired Pi reports its interface
        with no network name.
        """
        interface, address = self._route()
        link: Dict[str, object] = {
            "interface": interface or WIFI_INTERFACE,
            "ssid": None,
            "signal_dbm": None,
            "ip_address": address,
            "hostname": self._safe_hostname(),
        }
        if interface is None or interface.startswith("wl"):
            wifi = interface or WIFI_INTERFACE
            status = self._run(["wpa_cli", "-i", wifi, "status"])
            if status:
                fields = _key_values(status)
                if fields.get("wpa_state") == "COMPLETED" and fields.get("ssid"):
                    link["interface"] = wifi
                    link["ssid"] = decode_ssid(fields["ssid"])
                    link["ip_address"] = link["ip_address"] or fields.get("ip_address")
                    link["signal_dbm"] = self._signal(wifi)
        return link

    def Visible(self) -> List[Dict[str, object]]:
        """
        The networks the last scan heard, strongest first, one entry per name.
        Asks for a new scan now and then, so the list stays current without
        scanning on every page load.
        """
        self._maybe_scan()
        results = self._run(["wpa_cli", "-i", WIFI_INTERFACE, "scan_results"])
        if not results:
            return []

        strongest: Dict[str, Optional[int]] = {}
        # bssid / frequency / signal level / flags / ssid, tab-separated, after a header.
        for line in results.splitlines()[1:]:
            columns = line.split("\t")
            if len(columns) < 5 or not columns[4]:
                continue  # malformed, or a hidden network
            ssid = decode_ssid(columns[4])
            try:
                level: Optional[int] = int(columns[2])
            except ValueError:
                level = None
            known = strongest.get(ssid)
            if ssid not in strongest or (level is not None and (known is None or level > known)):
                strongest[ssid] = level
        ordered = sorted(strongest.items(), key=lambda item: (item[1] is None, -(item[1] or 0), item[0]))
        return [{"ssid": ssid, "signal_dbm": level} for ssid, level in ordered]

    def _route(self):
        """(interface, address) of the route out, from `ip route get`, or (None, None)."""
        output = self._run(["ip", "-4", "route", "get", "1.1.1.1"])
        if not output:
            return None, None
        device = re.search(r"\bdev\s+(\S+)", output)
        source = re.search(r"\bsrc\s+(\S+)", output)
        return (device.group(1) if device else None), (source.group(1) if source else None)

    def _signal(self, interface: str) -> Optional[int]:
        output = self._run(["wpa_cli", "-i", interface, "signal_poll"])
        if not output:
            return None
        try:
            return int(_key_values(output).get("RSSI", ""))
        except ValueError:
            return None

    def _maybe_scan(self) -> None:
        with self._lock:
            now = self._clock()
            if self._last_scan_request is not None and now - self._last_scan_request < SCAN_INTERVAL_SECONDS:
                return
            self._last_scan_request = now
        # Returns at once; wpa_supplicant scans in the background.
        self._run(["wpa_cli", "-i", WIFI_INTERFACE, "scan"])

    def _safe_hostname(self) -> Optional[str]:
        try:
            return self._hostname() or None
        except OSError:
            return None
