/**
 * Map tiles: monitor-service/controller/routes/maps.py.
 *
 * Loaded as images by components/radar/MapUnderlay.tsx, never fetched as
 * JSON. A tile that fails to load is left blank.
 */

/** GET /api/map/tiles/{z}/{x}/{y}.png */
export function mapTileUrl(zoom: number, x: number, y: number): string {
    return `/api/map/tiles/${zoom}/${x}/${y}.png`;
}
