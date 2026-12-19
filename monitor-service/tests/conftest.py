import os
import sys

# The service is run with monitor-service as the working directory (main.py
# does sys.path.append('./')), so imports are rooted there. Mirror that for
# tests instead of turning the package layout inside out.
sys.path.insert(0, os.path.abspath(os.path.join(os.path.dirname(__file__), "..")))


import pytest  # noqa: E402  (after the path setup above)
from fastapi.testclient import TestClient  # noqa: E402

from controller import api  # noqa: E402
from utils.config import ConfigManager  # noqa: E402


class SplitFlapController:
    """
    Enough of a Controller for the config and split-flap routes: a real
    ConfigManager over a test directory, and a split-flap display (or None, as
    in development mode). Counts the driver rebuilds it is asked for.
    """

    def __init__(self, tmp_path, display=None, channels=None):
        self.configManager = ConfigManager(str(tmp_path))
        if channels is not None:
            self.configManager.Set("splitflap.channels", channels)
        self.display = display
        self.reconfigured = 0

    def SplitFlap(self):
        return self.display

    def ReconfigureSplitFlap(self):
        self.reconfigured += 1


@pytest.fixture
def serve():
    """Serves the API with the controller given: `client = serve(controller)`."""
    client = TestClient(api.app)

    def attach(controller):
        api.AttachController(controller)
        return client

    yield attach
    if hasattr(api.app.state, "controller"):
        del api.app.state.controller
