import { useMemo, useState } from 'react';
import { Plane, Settings } from 'lucide-react';
import MapUnderlay from '../../components/radar/MapUnderlay';
import RadarDisplay from '../../components/radar/RadarDisplay';
import { FlightTicket } from '../../components/flight/FlightTicket';
import { liveTicket } from '../../components/flight/ticketContent';
import { Panel, SegmentedControl, Switch } from '../../components/ui';
import { isBoolean, oneOf, usePersistentState } from '../../lib/preferences';
import { formatRange, resolveMaxRange } from '../../lib/radar';
import { useReference } from '../../lib/reference';
import type { Flight } from '../../types';
import { Dock } from './Dock';
import { TargetList } from './TargetList';

const MAP_STYLES = ['Muted', 'Colour', 'Off'] as const;
type MapStyle = (typeof MAP_STYLES)[number];

interface DashboardViewProps {
    flights: readonly Flight[];
    /** The saved radar range, not the Backend form's: an unsaved edit must not redraw the scope. */
    maxRadarRange: number;
    /** The saved receiver position; null until the config is read, or while it is unset (0, 0). */
    home: { lat: number; lon: number } | null;
    selectedHex: string | null;
    onSelectTarget: (hex: string | null) => void;
}

/**
 * The live dashboard. The map is the page: the radar sits over it, and the
 * title, Map and Display settings, target list and flight card float on top.
 * The list folds into a round button, and the scope re-centres as it goes.
 */
export default function DashboardView({ flights, maxRadarRange, home, selectedHex, onSelectTarget }: DashboardViewProps) {
    const reference = useReference();
    const range = resolveMaxRange(maxRadarRange);

    // Where the docks stand is about this visit; how the map looks persists.
    const [tracksOpen, setTracksOpen] = useState(true);
    const [settingsOpen, setSettingsOpen] = useState(false);
    const [overlay, setOverlay] = usePersistentState('map.overlay', true, isBoolean);
    const [motion, setMotion] = usePersistentState('map.motion', true, isBoolean);
    const [mapStyle, setMapStyle] = usePersistentState<MapStyle>('map.style', 'Muted', oneOf(MAP_STYLES));

    const sorted = useMemo(() => [...flights].sort((a, b) => a.distance - b.distance), [flights]);
    const selected = sorted.find(flight => flight.hex === selectedHex) ?? null;
    const showMap = home !== null && mapStyle !== 'Off';

    return (
        <div
            className="ax-bleed"
            data-open={selected ? 'true' : 'false'}
            data-tracks={tracksOpen ? 'open' : 'closed'}
            data-map={mapStyle.toLowerCase()}
            data-overlay={overlay ? 'on' : 'off'}
        >
            <div className="ax-field__stage">
                {showMap && <MapUnderlay lat={home.lat} lon={home.lon} rangeNm={range} />}
                <div className="ax-field__scope">
                    <RadarDisplay
                        flights={sorted}
                        maxRadarRange={range}
                        selectedHex={selectedHex}
                        onSelect={onSelectTarget}
                        animate={motion}
                    />
                </div>
                {showMap && (
                    <p className="ax-field__credit micro">
                        ©{' '}
                        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
                            OpenStreetMap
                        </a>{' '}
                        contributors
                    </p>
                )}
            </div>

            <div className="ax-bleed__title ax-float">
                <div className="ax-float__text">
                    <p className="eyebrow ax-float__crumb">Monitor</p>
                    <h1 className="heading-3">Live Dashboard</h1>
                </div>
                <span className="micro ax-float__meta">Range {formatRange(range)} NM</span>
            </div>

            <Dock
                kind="settings"
                className="ax-bleed__settings"
                open={settingsOpen}
                onOpen={() => setSettingsOpen(true)}
                onClose={() => setSettingsOpen(false)}
                dotIcon={Settings}
                dotTitle="Map and display"
                closeTitle="Close map and display"
            >
                <Panel title="Map and Display" icon={Settings}>
                    <div className="ax-setting">
                        <div className="ax-setting__text">
                            <p className="label">Radar Overlay</p>
                            <p className="helper">Range rings, bearings and the sweep.</p>
                        </div>
                        <Switch label="Radar overlay" checked={overlay} onChange={setOverlay} />
                    </div>
                    <div className="ax-setting">
                        <div className="ax-setting__text">
                            <p className="label">Radar Motion</p>
                            <p className="helper">The turning sweep. Off holds it still.</p>
                        </div>
                        <Switch label="Radar motion" checked={motion} onChange={setMotion} />
                    </div>
                    <div className="ax-setting ax-setting--stack">
                        <div className="ax-setting__text">
                            <p className="label">Map Style</p>
                            {home === null && (
                                <p className="helper">Set the home position on the Backend page to draw the map.</p>
                            )}
                        </div>
                        <SegmentedControl label="Map style" size="sm" fill options={MAP_STYLES} value={mapStyle} onChange={setMapStyle} />
                    </div>
                </Panel>
            </Dock>

            <Dock
                kind="targets"
                className="ax-bleed__targets"
                open={tracksOpen}
                onOpen={() => setTracksOpen(true)}
                onClose={() => setTracksOpen(false)}
                dotIcon={Plane}
                dotTitle={`Show the target list, ${sorted.length} in range`}
                closeTitle="Minimize the target list"
            >
                <Panel title="Active Targets" icon={Plane} meta={`${sorted.length} in Range`} flush>
                    <TargetList flights={sorted} selectedHex={selectedHex} onSelect={onSelectTarget} rangeNm={range} />
                </Panel>
            </Dock>

            {selected && (
                <div className="ax-bleed__card">
                    <FlightTicket
                        key={selected.hex}
                        variant="wide"
                        label="Selected flight"
                        content={liveTicket(selected, reference)}
                        closeTitle="Close the flight card"
                        onClose={() => onSelectTarget(null)}
                    />
                </div>
            )}
        </div>
    );
}
