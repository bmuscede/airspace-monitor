import { useCallback, useEffect, useRef, useState } from 'react';
import { AppShell } from './components/shell/AppShell';
import ConfigGate from './components/settings/ConfigGate';
import DashboardView from './views/dashboard/DashboardView';
import AircraftView from './views/dashboard/AircraftView';
import HistoryView from './views/history/HistoryView';
import LogbookView from './views/history/LogbookView';
import TimelineView from './views/history/TimelineView';
import LogsView from './views/LogsView';
import SettingsOverview from './views/settings/SettingsOverview';
import BackendSettings from './views/settings/BackendSettings';
import SplitFlapSettings from './views/settings/SplitFlapSettings';
import NetworkSettings from './views/settings/NetworkSettings';
import SystemSettings from './views/settings/SystemSettings';
import { SETTINGS_PAGES } from './views/settings/pages';
import {
    fetchHistoryContactCount,
    pullLatestCode,
    restartService,
    setDisplayMode,
    shutdownService,
    startAircraftDbUpdate,
} from './api/service';
import { changedConfigKeys } from './lib/config';
import { errorReport, useErrorDialog } from './lib/errorDialog';
import type { View } from './lib/navigation';
import { useTheme } from './lib/preferences';
import { SPLITFLAP_PATHS, splitFlapChanges } from './lib/splitflap';
import { RECEIVER_STATUS, SERVICE_STATUS } from './lib/status';
import { useToast } from './lib/toast';
import { useApi } from './lib/useApi';
import { useLiveData } from './lib/useLiveData';
import { useRoute } from './lib/useRoute';
import { useSettings } from './lib/useSettings';
import { useWifi } from './lib/useWifi';
import type { AircraftDbStatus, GitStatus, SystemStatus } from './types';

/** How long the aircraft-DB row says "Updating" after the download starts (see handleCsvUpdate). */
const CSV_UPDATE_HOLD_MS = 5000;

export default function App() {
    const [view, navigate] = useRoute();
    const [theme, setTheme] = useTheme();
    const { showToast } = useToast();
    const { showError } = useErrorDialog();

    // Everything in config.json, shared by the Backend and Split-Flap pages.
    const settings = useSettings();
    const live = useLiveData();
    const wifi = useWifi();

    // Shared between the scope and the list, and kept across pages.
    const [selectedHex, setSelectedHex] = useState<string | null>(null);
    const [git, setGit] = useState<GitStatus>('idle');
    const [aircraftDb, setAircraftDb] = useState<AircraftDbStatus>('current');
    const [switchingMode, setSwitchingMode] = useState(false);

    // Ambient information rather than an action: a failure leaves "—" in place.
    const loadContactCount = useCallback((signal: AbortSignal) => fetchHistoryContactCount(signal), []);
    const contactCount = useApi(loadContactCount);
    const historyContactCount = contactCount.data ?? null;

    const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
    useEffect(() => {
        const pending = timers.current;
        return () => pending.forEach(clearTimeout);
    }, []);

    const systemStatus: SystemStatus = { service: live.service, receiver: live.receiver, git, aircraftDb };

    const handleGitPull = async () => {
        setGit('pulling');
        try {
            await pullLatestCode();
            setGit('updated');
            showToast('Codebase updated');
        } catch (err) {
            setGit('failed');
            showError(errorReport('Codebase not updated', err));
        }
    };

    const handleCsvUpdate = async () => {
        setAircraftDb('updating');
        try {
            const alreadyRunning = await startAircraftDbUpdate();
            showToast(alreadyRunning ? 'Aircraft DB update already running' : 'Aircraft DB update started', alreadyRunning ? 'info' : 'success');
            // TODO: API call to fetch aircraft database update progress and completion required; until then the row clears on a timer.
            timers.current.push(setTimeout(() => setAircraftDb('current'), CSV_UPDATE_HOLD_MS));
        } catch (err) {
            setAircraftDb('failed');
            showError(errorReport('Aircraft DB not updated', err));
        }
    };

    const handleRestart = async () => {
        live.setService('restarting');
        try {
            await restartService();
            showToast('Services restarting');
        } catch (err) {
            live.setService('offline');
            showError(errorReport('Services not restarted', err));
        }
    };

    const handleShutdown = async () => {
        try {
            // Blocks until open contacts are flushed, so by the time this
            // resolves the hardware loop really has stopped. Polling confirms it.
            await shutdownService();
            live.setService('offline');
            showToast('Monitor service shutting down');
        } catch (err) {
            showError(errorReport('Service not shut down', err));
        }
    };

    const handleDisplayMode = async (mode: string) => {
        if (mode === live.displayMode) return;
        setSwitchingMode(true);
        try {
            const actual = await setDisplayMode(mode);
            live.setDisplayMode(actual);
            showToast(`Hardware output set to ${actual}`);
        } catch (err) {
            showError(errorReport('Hardware output not changed', err));
        } finally {
            setSwitchingMode(false);
        }
    };

    const handleForgetCalibration = () => {
        void settings.writeKeys(
            { [SPLITFLAP_PATHS.calibrated]: false, [SPLITFLAP_PATHS.calibratedAt]: 0 },
            { success: 'Calibration forgotten', failure: 'Calibration not forgotten' }
        );
    };

    const gate = (page: (typeof SETTINGS_PAGES)[keyof typeof SETTINGS_PAGES], withSaveBar: boolean, children: React.ReactNode) => (
        <ConfigGate
            loaded={settings.loaded}
            loading={settings.loading}
            failed={settings.loadFailed}
            onRetry={settings.reload}
            breadcrumb={page.breadcrumb}
            title={page.title}
            description={page.description}
            withSaveBar={withSaveBar}
        >
            {children}
        </ConfigGate>
    );

    // The saved position, not the form's: an unsaved edit must not move the map.
    const { home_lat: homeLat, home_lon: homeLon } = settings.savedConfig;
    const home = settings.loaded && (homeLat !== 0 || homeLon !== 0) ? { lat: homeLat, lon: homeLon } : null;

    const pages: Record<View, () => React.ReactNode> = {
        dashboard: () => (
            <DashboardView
                flights={live.flights}
                maxRadarRange={settings.savedConfig.max_radar_range_nm}
                home={home}
                selectedHex={selectedHex}
                onSelectTarget={setSelectedHex}
            />
        ),
        'dashboard.aircraft': () => <AircraftView />,
        history: () => <HistoryView />,
        'history.logbook': () => <LogbookView />,
        'history.timeline': () => <TimelineView />,
        logs: () => <LogsView logs={live.logs} logLevel={settings.savedConfig.log_level} onOpenBackend={() => navigate('settings.backend')} />,
        settings: () =>
            gate(
                SETTINGS_PAGES.overview,
                false,
                <SettingsOverview
                    config={settings.savedConfig}
                    splitFlap={settings.savedSplitFlap}
                    unsavedBackend={changedConfigKeys(settings.config, settings.savedConfig).length}
                    unsavedSplitFlap={splitFlapChanges(settings.splitFlap, settings.savedSplitFlap).length}
                    networks={wifi.networks}
                    networksFailed={wifi.failed}
                    systemStatus={systemStatus}
                    displayMode={live.displayMode}
                    historyContactCount={historyContactCount}
                    onNavigate={navigate}
                />
            ),
        'settings.backend': () =>
            gate(
                SETTINGS_PAGES.backend,
                true,
                <BackendSettings
                    config={settings.config}
                    savedConfig={settings.savedConfig}
                    setConfigField={settings.setConfigField}
                    onDiscard={settings.discardConfig}
                    onSave={settings.saveConfig}
                    saving={settings.savingConfig}
                    historyContactCount={historyContactCount}
                />
            ),
        'settings.splitflap': () =>
            gate(
                SETTINGS_PAGES.splitflap,
                true,
                <SplitFlapSettings
                    splitFlap={settings.splitFlap}
                    savedSplitFlap={settings.savedSplitFlap}
                    onChange={settings.updateSplitFlap}
                    onDiscard={settings.discardSplitFlap}
                    onSave={settings.saveSplitFlap}
                    saving={settings.savingSplitFlap}
                    onForgetCalibration={handleForgetCalibration}
                />
            ),
        'settings.network': () => (
            <NetworkSettings
                networks={wifi.networks}
                loading={wifi.loading}
                failed={wifi.failed}
                busy={wifi.busy}
                onReload={wifi.reload}
                onAdd={wifi.add}
                onRemove={wifi.remove}
            />
        ),
        'settings.system': () => (
            <SystemSettings
                systemStatus={systemStatus}
                displayMode={live.displayMode}
                onSetDisplayMode={mode => void handleDisplayMode(mode)}
                switchingMode={switchingMode}
                onGitPull={() => void handleGitPull()}
                onCsvUpdate={() => void handleCsvUpdate()}
                onRestart={() => void handleRestart()}
                onShutdown={() => void handleShutdown()}
                historyContactCount={historyContactCount}
            />
        ),
    };

    return (
        <AppShell
            view={view}
            onNavigate={navigate}
            theme={theme}
            onThemeChange={setTheme}
            status={[
                { label: 'Service', ...SERVICE_STATUS[live.service] },
                { label: 'Receiver', ...RECEIVER_STATUS[live.receiver] },
            ]}
        >
            {pages[view]()}
        </AppShell>
    );
}
