import { useCallback, useState } from 'react';
import { Cpu, Download, GitPullRequest, Power, RefreshCw } from 'lucide-react';
import {
    Button,
    ConfirmDialog,
    FieldRow,
    Hint,
    Notice,
    PageHeader,
    Panel,
    ReadOnlyGrid,
    SegmentedControl,
    StatusIndicator,
} from '../../components/ui';
import { downloadLogFile } from '../../api/logs';
import { fetchSystemInfo } from '../../api/system';
import { errorReport, useErrorDialog } from '../../lib/errorDialog';
import { formatBytes, formatNumber, formatUptime, formatWhen } from '../../lib/format';
import { useApi } from '../../lib/useApi';
import { useNow } from '../../lib/useNow';
import { AIRCRAFT_DB_STATUS, GIT_STATUS, RECEIVER_STATUS } from '../../lib/status';
import type { SystemStatus } from '../../types';
import { SETTINGS_PAGES } from './pages';

const DISPLAY_MODES = ['E-Ink', 'Split-Flap'] as const;
type DisplayMode = (typeof DISPLAY_MODES)[number];

interface SystemSettingsProps {
    systemStatus: SystemStatus;
    displayMode: string;
    onSetDisplayMode: (mode: string) => void;
    switchingMode: boolean;
    onGitPull: () => void;
    onCsvUpdate: () => void;
    /** 0 to 1 while the aircraft database downloads, when the service knows. */
    aircraftDbProgress: number | null;
    onRestart: () => void;
    onShutdown: () => void;
    /** Contacts the history database is holding, from /api/history/stats. */
    historyContactCount: number | null;
}

export default function SystemSettings({
    systemStatus,
    displayMode,
    onSetDisplayMode,
    switchingMode,
    onGitPull,
    onCsvUpdate,
    aircraftDbProgress,
    onRestart,
    onShutdown,
    historyContactCount,
}: SystemSettingsProps) {
    const [confirmRestart, setConfirmRestart] = useState(false);
    const [confirmShutdown, setConfirmShutdown] = useState(false);
    const [downloading, setDownloading] = useState(false);
    const { showError } = useErrorDialog();
    const now = useNow();

    const loadInfo = useCallback((signal: AbortSignal) => fetchSystemInfo(signal), []);
    const info = useApi(loadInfo).data;
    const version = info?.version ?? null;
    const startedAt = info?.started_at ?? null;

    const handleDownloadLog = async () => {
        setDownloading(true);
        try {
            await downloadLogFile();
        } catch (err) {
            showError(errorReport('Log not downloaded', err));
        } finally {
            setDownloading(false);
        }
    };

    const restarting = systemStatus.service === 'restarting';
    const mode: DisplayMode = displayMode === 'Split-Flap' ? 'Split-Flap' : 'E-Ink';
    const git = GIT_STATUS[systemStatus.git];
    const aircraftDb = AIRCRAFT_DB_STATUS[systemStatus.aircraftDb];
    const aircraftDbText =
        systemStatus.aircraftDb === 'updating' && aircraftDbProgress !== null
            ? `${aircraftDb.text} ${Math.round(aircraftDbProgress * 100)}%`
            : aircraftDb.text;
    const page = SETTINGS_PAGES.system;

    return (
        <div className="am-page">
            <PageHeader breadcrumb={page.breadcrumb} title={page.title} description={page.description} />

            <Panel title="This Appliance" icon={Cpu} meta="/api/system/info">
                <ReadOnlyGrid
                    items={[
                        { label: 'Code Version', value: version && (version.branch ? `${version.commit} · ${version.branch}` : version.commit) },
                        { label: 'Service Uptime', value: startedAt === null ? null : formatUptime(startedAt, now) },
                        { label: 'Started', value: startedAt === null ? null : formatWhen(startedAt, now) },
                        { label: 'Receiver Link', value: RECEIVER_STATUS[systemStatus.receiver].text, mono: false },
                        { label: 'Config File', value: 'monitor-service/config.json' },
                        {
                            label: 'History Database',
                            value:
                                historyContactCount === null
                                    ? null
                                    : [`${formatNumber(historyContactCount)} contacts`, info?.history_db_bytes != null && formatBytes(info.history_db_bytes)]
                                          .filter(Boolean)
                                          .join(' · '),
                        },
                    ]}
                />
                <div className="mt-4 mb-2">
                    <Notice stub>
                        Code version, uptime, start time and file sizes are not reported by the service yet. The receiver link and service
                        state come from <span className="code">/api/state</span>, and the contact count from{' '}
                        <span className="code">/api/history/stats</span>.
                    </Notice>
                </div>
                <FieldRow first align="center" label="Hardware Output" help="Which display the service drives. Switches as soon as it is picked.">
                    <div className="flex flex-wrap items-center gap-3">
                        <SegmentedControl<DisplayMode>
                            label="Hardware output"
                            options={DISPLAY_MODES}
                            value={mode}
                            disabled={switchingMode}
                            onChange={next => onSetDisplayMode(next)}
                        />
                        {switchingMode && <span className="helper text-ink-muted">Switching…</span>}
                    </div>
                    <Hint>
                        <span className="code">POST /api/mode</span> toggles between the two rather than setting one, so the request says
                        which was asked for and the reply is what the service actually switched to.
                    </Hint>
                </FieldRow>
            </Panel>

            <Panel title="Software and Data" icon={Download}>
                <FieldRow
                    first
                    align="center"
                    label="Update Codebase"
                    help={
                        <>
                            Pulls <span className="code">main</span> on the Pi. New code only runs after a restart, which this does not do
                            for you.
                        </>
                    }
                >
                    <div className="ax-set-action">
                        <StatusIndicator state={git.state}>{git.text}</StatusIndicator>
                        <Button icon={GitPullRequest} busy={systemStatus.git === 'pulling'} disabled={systemStatus.git === 'pulling'} onClick={onGitPull}>
                            Pull Latest
                        </Button>
                    </div>
                </FieldRow>
                <FieldRow align="center" label="Aircraft Database" help="The registration and type CSV behind every “A21N · C-GJWO” on the displays.">
                    <div className="ax-set-action">
                        <StatusIndicator state={aircraftDb.state}>{aircraftDbText}</StatusIndicator>
                        <Button icon={Download} disabled={systemStatus.aircraftDb === 'updating'} onClick={onCsvUpdate}>
                            Update Now
                        </Button>
                    </div>
                    <Hint className="text-right">
                        <span className="code">GET /api/update-db</span> follows the download to the end
                        {info?.aircraft_db ? `; the CSV in use has ${formatNumber(info.aircraft_db.rows)} rows` : ''}.
                    </Hint>
                </FieldRow>
                <FieldRow align="center" label="Live Log" help="Kept in tmpfs so the SD card survives; cleared on every boot.">
                    <div className="ax-set-action">
                        {info?.live_log_bytes != null && <span className="code text-ink-muted">{formatBytes(info.live_log_bytes)}</span>}
                        <Button icon={Download} busy={downloading} disabled={downloading} onClick={() => void handleDownloadLog()}>
                            Download
                        </Button>
                    </div>
                    <Hint className="text-right">
                        The whole file, from <span className="code">GET /api/logs/file</span>. Live Logs shows only the last 200 lines.
                    </Hint>
                </FieldRow>
            </Panel>

            <Panel title="Power" tone="danger" description="Both of these interrupt tracking and the hardware display. Both confirm first, naming what stops.">
                <FieldRow
                    first
                    align="center"
                    label="Restart Services"
                    help="Stops and starts the monitor service. Out for a few seconds; tracking resumes on its own, and open contacts are flushed to history first."
                >
                    <div className="ax-set-action">
                        <StatusIndicator state={restarting ? 'caution' : 'nominal'}>{restarting ? 'Restarting' : 'Ready'}</StatusIndicator>
                        <Button variant="danger" icon={RefreshCw} busy={restarting} disabled={restarting} onClick={() => setConfirmRestart(true)}>
                            Restart
                        </Button>
                    </div>
                </FieldRow>
                <FieldRow
                    align="center"
                    label="Shut Down"
                    help="Closes the history database cleanly and stops. Nothing here can bring it back — someone has to power-cycle the Pi."
                >
                    <div className="ax-set-action">
                        <Button variant="danger-ghost" icon={Power} onClick={() => setConfirmShutdown(true)}>
                            Shut Down
                        </Button>
                    </div>
                </FieldRow>
            </Panel>

            <p className="helper am-footnote">
                The actions are <span className="code">POST /api/git-pull</span>, <span className="code">/api/update-db</span>,{' '}
                <span className="code">/api/restart-service</span> and <span className="code">/api/shutdown</span>. The figures above come
                from <span className="code">GET /api/system/info</span>.
            </p>

            <ConfirmDialog
                open={confirmRestart}
                destructive
                title="Restart services?"
                description="The monitor service and its hardware output stop for a few seconds while it restarts. Open contacts are flushed to history first, and aircraft tracking resumes automatically."
                confirmLabel="Restart Services"
                onConfirm={() => {
                    setConfirmRestart(false);
                    onRestart();
                }}
                onCancel={() => setConfirmRestart(false)}
            />
            <ConfirmDialog
                open={confirmShutdown}
                destructive
                title="Shut down the monitor service?"
                description="Tracking, the hardware display and this dashboard all stop. The history database is closed cleanly first. Nothing in the browser can start it again — someone has to power-cycle the Pi."
                confirmLabel="Shut Down"
                onConfirm={() => {
                    setConfirmShutdown(false);
                    onShutdown();
                }}
                onCancel={() => setConfirmShutdown(false)}
            />
        </div>
    );
}
