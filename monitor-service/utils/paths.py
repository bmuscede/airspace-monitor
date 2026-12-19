"""
Paths that are required for the software.

`data/` at the top of the repository is shared between the monitor service and
the dashboard, so every path starts there.
"""

import os

# The repository root.
REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))

# The shared data directory (fonts, logos, weather icons, the aircraft
# database and the contact history).
DATA_DIR = os.path.join(REPO_ROOT, "data")

# Fonts used by the repo.
FONTS_DIR = os.path.join(DATA_DIR, "fonts")
FONT_BOLD_PATH = os.path.join(FONTS_DIR, "DejaVuSansMono-Bold.ttf")
FONT_REGULAR_PATH = os.path.join(FONTS_DIR, "DejaVuSansMono.ttf")

# Aircraft logos and weather logos.
LOGO_DIR = os.path.join(DATA_DIR, "logos")
WEATHER_MONO_DIR = os.path.join(DATA_DIR, "weather-mono")
AIRCRAFT_COLOURS_PATH = os.path.join(DATA_DIR, "aircraft_colours.csv")

# The OpenSky aircraft database that ships with the repository.
AIRCRAFT_DB_PATH = os.path.join(DATA_DIR, "aircraft_database.csv")

# Where "Update DB" on the dashboard saves a fresh download. Kept apart from the
# bundled file.
AIRCRAFT_DB_UPDATE_PATH = os.path.join(DATA_DIR, "aircraft_database.downloaded.csv")

# The flight history.
HISTORY_DB_PATH = os.path.join(DATA_DIR, "history.db")

# Map tiles under the radar, fetched once and kept (data/map_tiles.py).
MAP_TILE_DIR = os.path.join(DATA_DIR, "map-tiles")
