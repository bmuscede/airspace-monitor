/**
 * The Airspace Monitor wordmark: the scope mark in signal, AIRSPACE in tracked
 * Barlow capitals, and MONITOR in Plex Mono with a rule out to the name's width.
 * Drawn in CSS so it follows the theme; size it with font-size.
 */
export function Wordmark({ className }: { className?: string }) {
    return (
        <span className={`ax-wordmark ${className ?? ''}`} role="img" aria-label="Airspace Monitor">
            <span className="ax-wordmark__mark" aria-hidden="true" />
            <span className="ax-wordmark__text" aria-hidden="true">
                <span className="ax-wordmark__name">Airspace</span>
                <span className="ax-wordmark__sub">Monitor</span>
            </span>
        </span>
    );
}
