import { useState } from 'react';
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
import { formatNumber } from '../../lib/format';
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
    onRestart,
    onShutdown,
    historyContactCount,
}: SystemSettingsProps) {
    const [confirmRestart, setConfirmRestart] = useState(false);
    const [confirmShutdown, setConfirmShutdown] = useState(false);

    const restarting = systemStatus.service === 'restarting';
    const mode: DisplayMode = displayMode === 'Split-Flap' ? 'Split-Flap' : 'E-Ink';
    const git = GIT_STATUS[systemStatus.git];
    const aircraftDb = AIRCRAFT_DB_STATUS[systemStatus.aircraftDb];
    const page = SETTINGS_PAGES.system;

    return (
        <div className="am-page">
            <PageHeader breadcrumb={page.breadcrumb} title={page.title} description={page.description} />

            <Panel title="This Appliance" icon={Cpu} meta="/api/state">
                {/* TODO: API call to fetch the appliance's build and uptime (commit and branch, service start time, aircraft CSV rows and date, log and history.db sizes) required. */}
                <ReadOnlyGrid
                    items={[
                        { label: 'Code Version', value: null },
                        { label: 'Service Uptime', value: null },
                        { label: 'Started', value: null },
                        { label: 'Receiver Link', value: RECEIVER_STATUS[systemStatus.receiver].text, mono: false },
                        { label: 'Config File', value: 'monitor-service/config.json' },
                        {
                            label: 'History Database',
                            value: historyContactCount === null ? null : `${formatNumber(historyContactCount)} contacts`,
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
                        <StatusIndicator state={aircraftDb.state}>{aircraftDb.text}</StatusIndicator>
                        <Button icon={Download} disabled={systemStatus.aircraftDb === 'updating'} onClick={onCsvUpdate}>
                            Update Now
                        </Button>
                    </div>
                    {/* TODO: API call to fetch aircraft database update progress and completion required; the service answers as soon as the download starts. */}
                    <Hint className="text-right">
                        The service answers as soon as the download starts and never reports progress, so this row can only say that it
                        began.
                    </Hint>
                </FieldRow>
                <FieldRow align="center" label="Live Log" help="Kept in tmpfs so the SD card survives; cleared on every boot.">
                    {/* TODO: API call to fetch the whole live log file required; /api/logs returns only the last 200 parsed lines. */}
                    <div className="ax-set-action">
                        <StatusIndicator state="unknown">No Endpoint</StatusIndicator>
                        <Button icon={Download} disabled title="Downloading the log file needs an endpoint that serves it.">
                            Download
                        </Button>
                    </div>
                    <Hint className="text-right">
                        Disabled: <span className="code">/api/logs</span> returns the last 200 parsed lines for Live Logs, not the file
                        itself.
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
                Four of these are live endpoints: <span className="code">POST /api/git-pull</span>, <span className="code">/api/update-db</span>
                , <span className="code">/api/restart-service</span> and <span className="code">/api/shutdown</span>. Still missing: commit and
                branch, uptime, the CSV's row count and date, the log and database sizes, and an endpoint that serves the log file.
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
