from fastapi import APIRouter, HTTPException, Path
from fastapi.responses import FileResponse

from controller.routes.deps import ControllerDep
from data.map_tiles import MAX_ZOOM, TileError

router = APIRouter(prefix="/api/map", tags=["map"])

# The browser may keep a tile this long; the Pi keeps it longer.
TILE_CACHE_SECONDS = 24 * 60 * 60


@router.get("/tiles/{z}/{x}/{y}.png")
def get_map_tile(
    controller: ControllerDep,
    z: int = Path(ge=0, le=MAX_ZOOM),
    x: int = Path(ge=0),
    y: int = Path(ge=0),
):
    """
    One OpenStreetMap raster tile, fetched once and kept on the Pi so the map
    under the radar still draws when the Pi is offline. 404 for a tile that
    does not exist, 502 when there is none cached and the tile server could
    not supply it; the dashboard leaves that tile blank either way.
    """
    try:
        tile = controller.mapTiles.Get(z, x, y)
    except TileError as error:
        raise HTTPException(status_code=404 if error.missing else 502, detail=str(error))
    headers = {"Cache-Control": f"public, max-age={TILE_CACHE_SECONDS}"}
    if tile.stale:
        headers["Warning"] = '110 - "Response is stale"'
    return FileResponse(tile.path, media_type="image/png", headers=headers)
