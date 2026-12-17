from fastapi import APIRouter, Path

from controller.routes.deps import not_implemented

router = APIRouter(prefix="/api/map", tags=["map"])


@router.get("/tiles/{z}/{x}/{y}.png")
def get_map_tile(
    z: int = Path(ge=0, le=19),
    x: int = Path(ge=0),
    y: int = Path(ge=0),
):
    """
    One OpenStreetMap raster tile, fetched once and cached on the Pi so the
    map under the radar still draws when the Pi is offline.
    """
    # TODO: implement. The dashboard leaves a tile blank when this fails.
    raise not_implemented("serve map tiles")
