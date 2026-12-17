/**
 * Slippy-map tiles laid out under the radar so the map's scale matches the
 * scope's: the range ring is `rangeNm` from the receiver, on the map as on the
 * scope. Pure geometry, kept apart from React so it can be tested alone.
 */

// TODO: API call to fetch map tiles required. Proposed: a caching tile proxy on the service,
// GET /api/map/tiles/{z}/{x}/{y}.png, so the Pi fetches each tile once (OpenStreetMap's tile
// policy asks for caching) and the map still draws when the Pi has no internet. Until then the
// browser asks OpenStreetMap directly, and a tile that cannot be fetched simply stays blank.
export const MAP_TILE_URL = 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';

export const TILE_SIZE = 256;

/** Ground metres per tile pixel at the equator, zoom 0, in Web Mercator. */
const EQUATOR_METRES_PER_PIXEL = 156543.03392;
const METRES_PER_NM = 1852;
const MIN_ZOOM = 2;
const MAX_ZOOM = 17;

/** The scope's range ring as a share of its square: 100 of 224 viewBox units is the radius. */
export const RING_RADIUS_SHARE = 100 / 224;

export interface PlacedTile {
    key: string;
    url: string;
    left: number;
    top: number;
    size: number;
}

export interface TileLayout {
    zoom: number;
    tiles: PlacedTile[];
}

/**
 * The tiles covering a `width` × `height` stage centred on the receiver, with
 * the range ring `rangeNm` from it. The zoom is the closest one with at least
 * as much detail as the screen needs; tiles are then scaled down to fit.
 */
export function layoutTiles(lat: number, lon: number, rangeNm: number, width: number, height: number): TileLayout | null {
    if (!(width > 0 && height > 0 && rangeNm > 0) || Math.abs(lat) > 85) return null;

    const ringRadiusPx = Math.min(width, height) * RING_RADIUS_SHARE;
    const metresPerScreenPx = (rangeNm * METRES_PER_NM) / ringRadiusPx;
    const latRad = (lat * Math.PI) / 180;
    const groundAtZoom0 = EQUATOR_METRES_PER_PIXEL * Math.cos(latRad);

    const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, Math.ceil(Math.log2(groundAtZoom0 / metresPerScreenPx))));
    const scale = groundAtZoom0 / 2 ** zoom / metresPerScreenPx;

    const tilesAcross = 2 ** zoom;
    const world = TILE_SIZE * tilesAcross;
    const centreX = ((lon + 180) / 360) * world;
    const centreY = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * world;

    const halfW = width / 2 / scale;
    const halfH = height / 2 / scale;
    const firstX = Math.floor((centreX - halfW) / TILE_SIZE);
    const lastX = Math.floor((centreX + halfW) / TILE_SIZE);
    const firstY = Math.max(0, Math.floor((centreY - halfH) / TILE_SIZE));
    const lastY = Math.min(tilesAcross - 1, Math.floor((centreY + halfH) / TILE_SIZE));

    const size = TILE_SIZE * scale;
    const tiles: PlacedTile[] = [];
    for (let ty = firstY; ty <= lastY; ty += 1) {
        for (let tx = firstX; tx <= lastX; tx += 1) {
            const wrapped = ((tx % tilesAcross) + tilesAcross) % tilesAcross;
            tiles.push({
                key: `${zoom}/${tx}/${ty}`,
                url: MAP_TILE_URL.replace('{z}', String(zoom)).replace('{x}', String(wrapped)).replace('{y}', String(ty)),
                left: width / 2 + (tx * TILE_SIZE - centreX) * scale,
                top: height / 2 + (ty * TILE_SIZE - centreY) * scale,
                size,
            });
        }
    }
    return { zoom, tiles };
}
