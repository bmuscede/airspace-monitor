import { layoutTiles } from '../../lib/mapTiles';
import { useElementSize } from '../../lib/useElementSize';

interface MapUnderlayProps {
    /** The receiver: the centre of the map and of the scope. */
    lat: number;
    lon: number;
    rangeNm: number;
}

/**
 * The map under the radar. It fills the stage, centred on the receiver at the
 * scope's scale, and dims beyond the range ring (CSS). Its colour treatment
 * follows the theme and the Map Style setting through data attributes above it.
 */
export default function MapUnderlay({ lat, lon, rangeNm }: MapUnderlayProps) {
    const [ref, size] = useElementSize<HTMLDivElement>();
    const layout = layoutTiles(lat, lon, rangeNm, size.width, size.height);

    return (
        <div ref={ref} className="ax-field__map" aria-hidden="true">
            {layout?.tiles.map(tile => (
                <img
                    key={tile.key}
                    className="ax-field__tile"
                    src={tile.url}
                    alt=""
                    draggable={false}
                    decoding="async"
                    // Half a pixel of overlap hides the seams between scaled tiles.
                    style={{ left: tile.left, top: tile.top, width: tile.size + 0.5, height: tile.size + 0.5 }}
                    // No internet on the Pi, or a tile the server refused: leave a gap rather than a broken image.
                    onError={event => {
                        event.currentTarget.style.visibility = 'hidden';
                    }}
                />
            ))}
        </div>
    );
}
