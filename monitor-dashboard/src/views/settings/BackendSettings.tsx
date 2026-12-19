import { useCallback, useState } from 'react';
import { Activity, Clock, Eye, EyeOff, Plane, Radar, SquareSplitVertical, Terminal } from 'lucide-react';
import { Button, ConfirmDialog, FieldRow, Hint, Notice, PageHeader, Panel, SaveBar, SegmentedControl, TextField } from '../../components/ui';
import { fetchSystemInfo } from '../../api/system';
import { changedConfigKeys, configWarnings, shortensRetention, validateConfig } from '../../lib/config';
import { describeSeconds, formatBytes, formatNumber } from '../../lib/format';
import { numberValue, parseNumberInput } from '../../lib/forms';
import { useApi } from '../../lib/useApi';
import { LOG_LEVELS } from '../../types';
import type { Config, LogLevel, NumericConfigKey } from '../../types';
import { HomeAirportField } from './HomeAirportField';
import { SETTINGS_PAGES } from './pages';

interface BackendSettingsProps {
    config: Config;
    savedConfig: Config;
    setConfigField: <K extends keyof Config>(key: K, value: Config[K]) => void;
    onDiscard: () => void;
    onSave: () => void;
    saving: boolean;
    /** Contacts the service is holding, from /api/history/stats. */
    historyContactCount: number | null;
}

type KeyField = 'flightaware_api_key' | 'openweathermap_api_key';

/** How a number of seconds reads, with the saved value beside it once it has changed. */
function secondsHint(value: number, saved: number, zero: string, prefix = ''): string {
    if (!Number.isFinite(value) || value < 0) return '';
    const now = value === 0 ? zero : `${prefix}${describeSeconds(value)}`;
    return value === saved ? now : `${now}, was ${saved} s`;
}

export default function BackendSettings({
    config,
    savedConfig,
    setConfigField,
    onDiscard,
    onSave,
    saving,
    historyContactCount,
}: BackendSettingsProps) {
    const [revealed, setRevealed] = useState<Record<KeyField, boolean>>({ flightaware_api_key: false, openweathermap_api_key: false });
    const [confirmRetention, setConfirmRetention] = useState(false);

    const loadInfo = useCallback((signal: AbortSignal) => fetchSystemInfo(signal), []);
    const historyDbBytes = useApi(loadInfo).data?.history_db_bytes ?? null;

    const errors = validateConfig(config);
    const warnings = configWarnings(config);
    const changes = changedConfigKeys(config, savedConfig);
    const hasErrors = Object.keys(errors).length > 0;
    const canSave = changes.length > 0 && !hasErrors;
    const shortening = shortensRetention(config, savedConfig);

    const numberProps = (key: NumericConfigKey) => ({
        type: 'number',
        step: 'any',
        value: numberValue(config[key]),
        onChange: (event: React.ChangeEvent<HTMLInputElement>) => setConfigField(key, parseNumberInput(event.target.value)),
        error: errors[key],
    });

    const seconds = (key: NumericConfigKey, label: string, zero: string, prefix = '') => (
        <TextField
            label={label}
            hideLabel
            width="sm"
            unit="s"
            {...numberProps(key)}
            help={errors[key] ? undefined : secondsHint(config[key], savedConfig[key], zero, prefix)}
        />
    );

    const keyField = (key: KeyField, label: string) => (
        <div className="flex items-start gap-2">
            <TextField
                label={label}
                hideLabel
                width="md"
                type={revealed[key] ? 'text' : 'password'}
                value={config[key]}
                onChange={event => setConfigField(key, event.target.value)}
                placeholder="Not set"
                autoComplete="off"
                error={errors[key]}
                warning={warnings[key]}
            />
            <Button
                icon={revealed[key] ? EyeOff : Eye}
                iconOnly
                aria-label={revealed[key] ? `Hide ${label}` : `Show ${label}`}
                title={revealed[key] ? `Hide ${label}` : `Show ${label}`}
                onClick={() => setRevealed(previous => ({ ...previous, [key]: !previous[key] }))}
            />
        </div>
    );

    const handleSave = () => {
        // Shortening retention deletes rows on the service's next daily sweep,
        // which no other field on this page does.
        if (shortening) {
            setConfirmRetention(true);
            return;
        }
        onSave();
    };

    const page = SETTINGS_PAGES.backend;

    return (
        <div className="am-page">
            <PageHeader breadcrumb={page.breadcrumb} title={page.title} description={page.description}>
                <SaveBar
                    changeCount={changes.length}
                    canSave={canSave}
                    saving={saving}
                    blockedReason={hasErrors ? 'Fix the highlighted fields first.' : changes.length === 0 ? 'No unsaved changes.' : undefined}
                    onSave={handleSave}
                    onDiscard={onDiscard}
                />
            </PageHeader>

            <Panel title="Receiver" icon={Radar} meta="radar.*">
                <FieldRow first label="Home Position" help="Every distance and bearing is measured from here. Decimal degrees.">
                    <div className="flex flex-wrap gap-3">
                        <TextField label="Latitude" width="sm" {...numberProps('home_lat')} />
                        <TextField label="Longitude" width="sm" {...numberProps('home_lon')} />
                    </div>
                    <Hint>
                        −90 to 90 and −180 to 180. The service takes whatever is in <span className="code">config.json</span> without
                        checking, so a position out of range only shows up as a scope with nothing on it.
                    </Hint>
                </FieldRow>
                <FieldRow label="Radar Range" help="Outer ring of the scope, and the cut-off for what counts as a contact.">
                    <TextField label="Radar range" hideLabel width="sm" unit="NM" {...numberProps('max_radar_range_nm')} />
                </FieldRow>
                <FieldRow
                    label="Home Airport"
                    help="The airport beside the receiver, by ICAO code. History tells arrivals and departures here from overflights."
                >
                    <HomeAirportField
                        value={config.home_airport}
                        error={errors.home_airport}
                        onChange={value => setConfigField('home_airport', value)}
                    />
                </FieldRow>
            </Panel>

            <Panel title="FlightAware" icon={Plane} meta="Route lookups · flightaware.*">
                <FieldRow first label="API Base URL">
                    <TextField
                        label="FlightAware API base URL"
                        hideLabel
                        width="full"
                        value={config.flightaware_url}
                        onChange={event => setConfigField('flightaware_url', event.target.value)}
                        error={errors.flightaware_url}
                    />
                </FieldRow>
                <FieldRow label="API Key" help="Without it, origin and destination stay blank and the display falls back to the callsign alone.">
                    {keyField('flightaware_api_key', 'FlightAware API key')}
                    <div className="mt-3">
                        <Notice tone="caution" title="Worth Knowing">
                            <span className="code">GET /api/config</span> returns this key in plain text, so masking the field hides it
                            from the room, not from the network.
                        </Notice>
                    </div>
                </FieldRow>
                <FieldRow label="Cache Lifetime" help="How long a looked-up route is reused before asking again.">
                    {seconds('flightaware_cache_ttl', 'FlightAware cache lifetime', 'No caching', 'Reused for ')}
                </FieldRow>
            </Panel>

            <Panel title="Weather" icon={Activity} meta="Forecast on the idle display · openweathermap.*">
                <FieldRow first label="API Base URL">
                    <TextField
                        label="OpenWeatherMap API base URL"
                        hideLabel
                        width="full"
                        value={config.openweathermap_url}
                        onChange={event => setConfigField('openweathermap_url', event.target.value)}
                        error={errors.openweathermap_url}
                    />
                </FieldRow>
                <FieldRow
                    label="API Key"
                    help="The four-day forecast on the idle screen needs this. Without it the service asks anyway and gets 401s."
                >
                    {keyField('openweathermap_api_key', 'OpenWeatherMap API key')}
                </FieldRow>
                <FieldRow label="Cache Lifetime" help="The forecast is fetched for the home position; its city name comes back with the response.">
                    {seconds('openweathermap_cache_ttl', 'Weather cache lifetime', 'No caching', 'Reused for ')}
                </FieldRow>
            </Panel>

            <Panel title="Display Timing" icon={SquareSplitVertical} meta="Applied next cycle · display.*">
                <FieldRow
                    first
                    label="Change Interval"
                    help="The shortest time between showing one flight and the next, on both the E-Ink and the split-flap. The screen is only redrawn when what it shows changes."
                >
                    {seconds('display_refresh_seconds', 'Change interval', 'Off')}
                </FieldRow>
                <FieldRow
                    label="Hold After Signal Loss"
                    help="How long a flight stays up after the receiver stops hearing it, so a patchy signal does not blank the screen while someone is reading it."
                >
                    {seconds('display_hold_seconds', 'Hold after signal loss', 'Off')}
                </FieldRow>
                <FieldRow
                    label="Telemetry Refresh"
                    help="How often altitude, heading and speed are redrawn for the flight already on screen. 0 leaves them as first drawn."
                >
                    {seconds('display_telemetry_refresh_seconds', 'Telemetry refresh', 'Off')}
                </FieldRow>
                <FieldRow
                    label="Split-Flap Page Time"
                    help="With fewer rows than the flight has lines, the split-flap cycles between flight number, route and aircraft at this pace. 0 holds the first page."
                >
                    {seconds('splitflap_page_seconds', 'Split-flap page time', 'Holds the first page')}
                </FieldRow>
            </Panel>

            <Panel title="Contact History" icon={Clock} meta="Applied live, no restart · history.*">
                <FieldRow first label="Same-Visit Gap" help="An aircraft that drops out and comes back within this long counts as one visit rather than two.">
                    {seconds('history_contact_gap_seconds', 'Same-visit gap', '')}
                </FieldRow>
                <FieldRow label="Backstop Flush" help="How often open visits are written out, so a power cut costs minutes rather than hours.">
                    {seconds('history_flush_seconds', 'Backstop flush', '')}
                </FieldRow>
                <FieldRow label="Retention" help="Older contacts are swept daily; the per-day counts survive the sweep, the individual rows do not.">
                    <TextField label="Retention" hideLabel width="sm" unit="days" {...numberProps('history_retention_days')} />
                    {shortening && (
                        <Hint tone="caution">Shorter than the saved {savedConfig.history_retention_days} days, so saving asks first.</Hint>
                    )}
                    <Hint>
                        {historyContactCount === null ? (
                            'The number of contacts held could not be read just now.'
                        ) : (
                            <>
                                Now holding <span className="code">{formatNumber(historyContactCount)}</span> contacts
                                {historyDbBytes != null && (
                                    <>
                                        {' '}
                                        in <span className="code">{formatBytes(historyDbBytes)}</span>
                                    </>
                                )}
                                .
                            </>
                        )}{' '}
                        Shortening this deletes rows on the next sweep.
                    </Hint>
                </FieldRow>
            </Panel>

            <Panel title="Logging" icon={Terminal} meta="Applied live · log_level">
                <FieldRow first label="Level" help="Sets what reaches the log file. The Live Logs filters only hide what is already there.">
                    <SegmentedControl<LogLevel>
                        label="Log level"
                        options={LOG_LEVELS}
                        value={config.log_level}
                        onChange={level => setConfigField('log_level', level)}
                    />
                    <Hint>DEBUG on a busy sky fills the 16 MB tmpfs log in well under an hour.</Hint>
                    <Hint tone="fault">{errors.log_level}</Hint>
                </FieldRow>
            </Panel>

            <p className="helper am-footnote">
                Every field here is a config key the service already defines. <span className="code">POST /api/config</span> applies{' '}
                <span className="code">log_level</span> and the three <span className="code">history.*</span> values to the live objects
                rather than waiting for a restart. The rest take effect when the service next reads them — the radar position, range
                and display timings on the next cycle, the API settings on the next lookup.
            </p>

            <ConfirmDialog
                open={confirmRetention}
                destructive
                title="Shorten history retention?"
                description={`Keeping ${Number.isFinite(config.history_retention_days) ? config.history_retention_days : 0} days instead of ${savedConfig.history_retention_days} means the service deletes everything older on its next daily sweep. The per-day counts survive; the individual contacts do not.`}
                confirmLabel="Save and Shorten"
                onConfirm={() => {
                    setConfirmRetention(false);
                    onSave();
                }}
                onCancel={() => setConfirmRetention(false)}
            />
        </div>
    );
}
