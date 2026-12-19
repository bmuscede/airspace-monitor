import { useCallback } from 'react';
import { Cpu, Server, SquareSplitVertical, TriangleAlert, Wifi } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Button, FieldRow, PageHeader, Panel, ReadOnlyGrid, StatusIndicator } from '../../components/ui';
import type { ReadOnlyItem } from '../../components/ui';
import { fetchNetworkLink } from '../../api/network';
import { fetchSystemInfo } from '../../api/system';
import { formatNumber } from '../../lib/format';
import { describeNights } from '../../lib/splitflap';
import { useApi } from '../../lib/useApi';
import type { View } from '../../lib/navigation';
import { AIRCRAFT_DB_STATUS } from '../../lib/status';
import type { Config, SplitFlapConfig, SystemStatus, WifiNetwork } from '../../types';
import { SETTINGS_PAGES } from './pages';

interface SettingsOverviewProps {
    config: Config;
    splitFlap: SplitFlapConfig;
    unsavedBackend: number;
    unsavedSplitFlap: number;
    networks: WifiNetwork[];
    networksFailed: boolean;
    systemStatus: SystemStatus;
    displayMode: string;
    historyContactCount: number | null;
    onNavigate: (view: View) => void;
}

interface Attention {
    label: string;
    help: string;
    state: string;
    view: View;
    open: string;
}

interface Card {
    title: string;
    icon: LucideIcon;
    meta: string;
    description: string;
    facts: ReadOnlyItem[];
    note: string;
    view: View;
    open: string;
}

/** Decimal degrees with a true minus sign: "45.3225, −75.6692". */
function formatPosition(lat: number, lon: number): string {
    const signed = (value: number) => (value < 0 ? `−${Math.abs(value)}` : String(value));
    return `${signed(lat)}, ${signed(lon)}`;
}

function formatCalibration(at: number): string {
    if (!Number.isFinite(at) || at <= 0) return 'Calibrated, date not recorded';
    const date = new Date(at * 1000);
    return `Calibrated ${date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, ${date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`;
}

/** The things on the four pages that most likely need a look, worst first. */
function attentionItems(props: SettingsOverviewProps): Attention[] {
    const { config, splitFlap, unsavedBackend, unsavedSplitFlap, networksFailed, systemStatus } = props;
    const items: Attention[] = [];
    const backend = { view: 'settings.backend' as const, open: 'Open Backend' };

    if (systemStatus.receiver === 'disconnected') {
        items.push({ label: 'Receiver', help: 'readsb is not answering, so nothing new reaches the scope or the history.', state: 'Disconnected', view: 'settings.system', open: 'Open System' });
    }
    if (config.home_lat === 0 && config.home_lon === 0) {
        items.push({ label: 'Home Position', help: 'Not set, so every distance and bearing is measured from 0°, 0° and the map stays blank.', state: 'Not Set', ...backend });
    }
    if (!config.flightaware_api_key.trim()) {
        items.push({ label: 'FlightAware API Key', help: 'Not set, so origin and destination stay blank and the display falls back to the callsign alone.', state: 'Not Set', ...backend });
    }
    if (!config.openweathermap_api_key.trim()) {
        items.push({ label: 'Weather API Key', help: 'Not set, so the idle screen shows no forecast and every lookup is refused.', state: 'Not Set', ...backend });
    }
    if (config.log_level === 'DEBUG') {
        items.push({ label: 'Log Level', help: 'DEBUG on a busy sky fills the 16 MB log in well under an hour.', state: 'DEBUG', ...backend });
    }
    if (splitFlap.enabled && !splitFlap.calibration.calibrated) {
        items.push({ label: 'Split-Flap Calibration', help: 'The service measures home offsets the next time it starts the display, which takes the flaps through a full homing pass.', state: 'Not Calibrated', view: 'settings.splitflap', open: 'Open Split-Flap' });
    }
    if (networksFailed) {
        items.push({ label: 'Saved Networks', help: 'The list could not be read just now, so the Network page may be out of date.', state: 'Not Read', view: 'settings.network', open: 'Open Network' });
    }
    if (unsavedBackend > 0) {
        items.push({ label: 'Backend', help: 'Edits on the Backend page have not been saved yet.', state: `${unsavedBackend} Unsaved`, ...backend });
    }
    if (unsavedSplitFlap > 0) {
        items.push({ label: 'Split-Flap', help: 'Edits on the Split-Flap page have not been saved yet.', state: `${unsavedSplitFlap} Unsaved`, view: 'settings.splitflap', open: 'Open Split-Flap' });
    }
    return items;
}

/**
 * The Settings page itself: what needs a look first, then one card per area
 * with its main values and a way in.
 */
export default function SettingsOverview(props: SettingsOverviewProps) {
    const { config, splitFlap, networks, systemStatus, displayMode, historyContactCount, onNavigate } = props;
    const attention = attentionItems(props);
    const page = SETTINGS_PAGES.overview;
    const keyState = (key: string) => (key.trim() ? 'Set' : 'Not Set');

    const loadLink = useCallback((signal: AbortSignal) => fetchNetworkLink(signal), []);
    const loadInfo = useCallback((signal: AbortSignal) => fetchSystemInfo(signal), []);
    const link = useApi(loadLink).data;
    const version = useApi(loadInfo).data?.version ?? null;

    const cards: Card[] = [
        {
            title: 'Backend',
            icon: Server,
            meta: '/api/config',
            description: 'Receiver position, lookups, timings and history.',
            facts: [
                { label: 'Home Position', value: formatPosition(config.home_lat, config.home_lon) },
                { label: 'Radar Range', value: `${config.max_radar_range_nm} NM` },
                { label: 'Home Airport', value: config.home_airport || 'None', mono: !!config.home_airport },
                { label: 'FlightAware Key', value: keyState(config.flightaware_api_key), mono: false },
                { label: 'Weather Key', value: keyState(config.openweathermap_api_key), mono: false },
                { label: 'Change Interval', value: `${config.display_refresh_seconds} s` },
                { label: 'Retention', value: `${config.history_retention_days} days` },
                { label: 'Log Level', value: config.log_level },
            ],
            note: 'Timings and cache lifetimes are on its page',
            view: 'settings.backend',
            open: 'Open Backend',
        },
        {
            title: 'Split-Flap',
            icon: SquareSplitVertical,
            meta: '/api/config',
            description: 'Modules, character sets and how the flaps behave.',
            facts: [
                { label: 'Display', value: splitFlap.enabled ? 'Enabled' : 'Disabled', mono: false },
                { label: 'Modules', value: String(splitFlap.modules.length) },
                { label: 'Rows', value: String(splitFlap.rows.length) },
                { label: 'Character Sets', value: splitFlap.charsets.map(set => set.name).join(', ') },
                { label: 'Serial Port', value: splitFlap.port.trim() || 'Auto-detect', mono: !!splitFlap.port.trim() },
                { label: 'Auto Re-home', value: splitFlap.autoRehome.enabled ? 'On' : 'Off', mono: false },
                {
                    label: 'Quiet Hours',
                    value: splitFlap.quietHours.enabled
                        ? `${splitFlap.quietHours.start}–${splitFlap.quietHours.end}, ${describeNights(splitFlap.quietHours.days)}`
                        : 'Off',
                    mono: false,
                },
            ],
            note: splitFlap.calibration.calibrated ? formatCalibration(splitFlap.calibration.calibratedAt) : 'Not calibrated',
            view: 'settings.splitflap',
            open: 'Open Split-Flap',
        },
        {
            title: 'Network',
            icon: Wifi,
            meta: '/api/network/link',
            description: 'How the appliance gets online and how you reach it.',
            facts: [
                { label: 'Dashboard', value: window.location.origin },
                {
                    label: 'Saved Networks',
                    value: networks.length === 0 ? 'None' : networks.length === 1 ? networks[0].ssid : `${networks[0].ssid} +${networks.length - 1}`,
                    mono: false,
                },
                { label: 'Connected To', value: link?.ssid ?? null, mono: false },
                { label: 'Signal', value: link?.signal_dbm != null ? `${link.signal_dbm} dBm` : null },
                { label: 'IP Address', value: link?.ip_address ?? null },
            ],
            note: link?.ssid ? `Online through ${link.interface}` : 'The live link is not reported yet',
            view: 'settings.network',
            open: 'Open Network',
        },
        {
            title: 'System',
            icon: Cpu,
            meta: '/api/system/info',
            description: 'Hardware output, data files and power.',
            facts: [
                { label: 'Hardware Output', value: displayMode, mono: false },
                { label: 'Aircraft Database', value: AIRCRAFT_DB_STATUS[systemStatus.aircraftDb].text, mono: false },
                { label: 'History Database', value: historyContactCount === null ? null : `${formatNumber(historyContactCount)} contacts` },
                { label: 'Config File', value: 'monitor-service/config.json' },
                { label: 'Code Version', value: version && (version.branch ? `${version.commit} · ${version.branch}` : version.commit) },
            ],
            note: 'Restart and shut down are on this page',
            view: 'settings.system',
            open: 'Open System',
        },
    ];

    return (
        <div className="am-page">
            <PageHeader breadcrumb={page.breadcrumb} title={page.title} description={page.description} />

            <Panel
                title="Needs Attention"
                icon={TriangleAlert}
                meta={attention.length === 0 ? 'Nothing to look at' : `${attention.length} to look at`}
            >
                {attention.length === 0 ? (
                    <FieldRow first align="center" label="All Clear" help="Every setting the service reports looks the way it should.">
                        <div className="ax-set-attn">
                            <StatusIndicator state="nominal">Nominal</StatusIndicator>
                        </div>
                    </FieldRow>
                ) : (
                    attention.map((item, index) => (
                        <FieldRow key={item.label} first={index === 0} align="center" label={item.label} help={item.help}>
                            <div className="ax-set-attn">
                                <StatusIndicator state="caution">{item.state}</StatusIndicator>
                                <Button onClick={() => onNavigate(item.view)}>{item.open}</Button>
                            </div>
                        </FieldRow>
                    ))
                )}
            </Panel>

            <div className="ax-set-grid">
                {cards.map(card => (
                    <Panel key={card.title} title={card.title} icon={card.icon} meta={card.meta} description={card.description} className="ax-set-card">
                        <ReadOnlyGrid items={card.facts} />
                        <div className="ax-set-card__foot">
                            <span className="helper">{card.note}</span>
                            <Button onClick={() => onNavigate(card.view)}>{card.open}</Button>
                        </div>
                    </Panel>
                ))}
            </div>

            <p className="helper am-footnote">
                Backend and Split-Flap come from <span className="code">GET /api/config</span>, the saved networks from{' '}
                <span className="code">/api/wifi</span>, and the rest from <span className="code">/api/state</span> and{' '}
                <span className="code">/api/history/stats</span>. A dash is something the service does not report yet.
            </p>
        </div>
    );
}
