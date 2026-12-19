import { useMemo, useState } from 'react';
import { Activity, Cpu, MoonStar, Plus, RefreshCw, SquareSplitVertical, Terminal, Trash2, Wrench, X } from 'lucide-react';
import {
    Button,
    ConfirmDialog,
    FieldRow,
    Hint,
    Icon,
    Notice,
    PageHeader,
    Panel,
    PromptDialog,
    SaveBar,
    Select,
    StatusIndicator,
    Switch,
    Tag,
    TextField,
} from '../../components/ui';
import type { StatusState } from '../../components/ui/types';
import { createCharset, deleteCharset, runDisplayTest } from '../../api/splitflap';
import type { DisplayTest, ModuleHealth, ModuleState, SplitFlapState } from '../../api/types';
import { cx } from '../../lib/cx';
import { errorReport, useErrorDialog } from '../../lib/errorDialog';
import { useToast } from '../../lib/toast';
import { numberValue, parseNumberInput } from '../../lib/forms';
import {
    DEFAULT_CHARSET_NAME,
    WEEKDAYS,
    addRow,
    charsetUsage,
    flapLabel,
    formatFlapTokens,
    hasSplitFlapErrors,
    parseFlapTokens,
    removeRow,
    rowCharset,
    rowSpans,
    setCharsetFallback,
    setCharsetFlaps,
    setModule,
    setRowCharset,
    setRowLength,
    splitFlapChanges,
    splitFlapWarnings,
    validateSplitFlap,
} from '../../lib/splitflap';
import type { QuietHoursConfig, SplitFlapConfig, Weekday } from '../../types';
import { SETTINGS_PAGES } from './pages';
import { useSplitFlapLive } from './useSplitFlapLive';

interface SplitFlapSettingsProps {
    splitFlap: SplitFlapConfig;
    savedSplitFlap: SplitFlapConfig;
    onChange: (updater: (previous: SplitFlapConfig) => SplitFlapConfig) => void;
    onDiscard: () => void;
    onSave: () => void;
    saving: boolean;
    /** Clears splitflap.calibration so the service measures offsets again. */
    onForgetCalibration: () => void;
    /** Reads config.json again, after an action that wrote it directly. */
    onReload: () => void;
}

const CHIP_LIMIT = 24;
const CHARSET_NAME = /^[A-Za-z0-9_-]{1,32}$/;

const MODULE_STATE: Record<ModuleState, { shape: StatusState; text: string }> = {
    homed: { shape: 'nominal', text: 'Homed' },
    rehomed: { shape: 'caution', text: 'Re-homed' },
    homing: { shape: 'info', text: 'Homing' },
    gave_up: { shape: 'fault', text: 'Gave Up' },
    fault: { shape: 'fault', text: 'Fault' },
    unknown: { shape: 'unknown', text: 'Unknown' },
};

const NIGHT_LABEL: Record<Weekday, string> = { mon: 'Mon', tue: 'Tue', wed: 'Wed', thu: 'Thu', fri: 'Fri', sat: 'Sat', sun: 'Sun' };

const TEST_TOAST: Record<DisplayTest['test'], string> = {
    rehome: 'Re-homing every module',
    cycle: 'Cycling every flap',
    text: 'Text sent to the flaps',
};

function formatTimestamp(seconds: number): string | null {
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    const date = new Date(seconds * 1000);
    const day = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    return `${day}, ${time}`;
}

function moduleTitle(module: ModuleHealth): string {
    const parts = [`Channel ${module.channel}`];
    if (module.rehome_count > 0) {
        parts.push(`re-homed ${module.rehome_count} ${module.rehome_count === 1 ? 'time' : 'times'}`);
        const last = module.last_rehome_at ? formatTimestamp(module.last_rehome_at) : null;
        if (last) parts.push(`last ${last}`);
    }
    return parts.join(', ');
}

/**
 * Why the hardware cannot be acted on right now, or null when it can. Goes by
 * the saved config as well as the live state: the switch on this page means
 * nothing to the service until it is saved.
 */
function hardwareBlocked(enabled: boolean, live: SplitFlapState | undefined): string | null {
    if (!enabled) return 'The display is switched off. Switch it on and save first.';
    if (!live) return 'Waiting for the service to report on the display.';
    if (live.calibrating) return 'The display is calibrating.';
    if (live.connected === null) return 'The service is not driving the display.';
    if (!live.connected) return 'The service is not connected to the display.';
    return null;
}

/** What to say where the flaps would be drawn, when there is nothing live to draw. */
function notShowingReason(enabled: boolean, live: SplitFlapState | undefined): string {
    if (!enabled) return 'The display is switched off, so the service leaves the modules alone. What is drawn above is the configured shape.';
    if (!live) return 'Asking the service what the modules show.';
    if (live.connected === null) {
        return 'The service is not driving the display: it runs without one in development mode, and otherwise Live Logs say why it could not start it.';
    }
    if (!live.connected) {
        return `Waiting for the controller${live.port ? ` on ${live.port}` : ''}. Check the USB cable, and that nothing else (web app, serial monitor) has the port open.`;
    }
    return 'Waiting for the modules to report.';
}

export default function SplitFlapSettings({
    splitFlap,
    savedSplitFlap,
    onChange,
    onDiscard,
    onSave,
    saving,
    onForgetCalibration,
    onReload,
}: SplitFlapSettingsProps) {
    const [selectedSet, setSelectedSet] = useState(DEFAULT_CHARSET_NAME);
    const [bulkText, setBulkText] = useState('');
    const [confirmClear, setConfirmClear] = useState(false);
    const [confirmForget, setConfirmForget] = useState(false);
    const [confirmCalibrate, setConfirmCalibrate] = useState(false);
    const [askText, setAskText] = useState(false);
    const [askCharset, setAskCharset] = useState(false);
    const [pendingDelete, setPendingDelete] = useState<string | null>(null);
    // The action in flight, if any: one at a time, since they share the serial port.
    const [running, setRunning] = useState<string | null>(null);
    // Flaps the last text test asked for that the modules do not carry.
    const [missingFlaps, setMissingFlaps] = useState<string[]>([]);
    const { showToast } = useToast();
    const { showError } = useErrorDialog();

    const { state: live, health, ports, refresh, calibrate } = useSplitFlapLive(onReload);

    const run = async (key: string, action: () => Promise<void>, success: string, failure: string, after?: () => void) => {
        setRunning(key);
        try {
            await action();
            showToast(success);
            after?.();
        } catch (err) {
            showError(errorReport(failure, err));
        } finally {
            setRunning(null);
        }
    };

    const runTest = (test: DisplayTest) =>
        void run(
            test.test,
            async () => {
                const result = await runDisplayTest(test);
                setMissingFlaps(test.test === 'text' ? result.missing : []);
            },
            TEST_TOAST[test.test],
            'Display test not run',
            refresh
        );

    const errors = validateSplitFlap(splitFlap);
    const warnings = splitFlapWarnings(splitFlap);
    const changes = splitFlapChanges(splitFlap, savedSplitFlap);
    const blocked = hasSplitFlapErrors(errors);
    const canSave = changes.length > 0 && !blocked;

    const spans = rowSpans(splitFlap);
    const usage = charsetUsage(splitFlap);
    const names = splitFlap.charsets.map(set => set.name);
    const active = splitFlap.charsets.find(set => set.name === selectedSet) ?? splitFlap.charsets[0];

    const parsed = useMemo(() => {
        if (!bulkText) return { tokens: [] as string[], error: null as string | null };
        try {
            return { tokens: parseFlapTokens(bulkText), error: null };
        } catch (err) {
            return { tokens: [], error: err instanceof Error ? err.message : String(err) };
        }
    }, [bulkText]);

    const appendFlaps = () => {
        if (!active || parsed.error || parsed.tokens.length === 0) return;
        onChange(previous => setCharsetFlaps(previous, active.name, [...active.flaps, ...parsed.tokens]));
        setBulkText('');
    };

    const setQuiet = (patch: Partial<QuietHoursConfig>) =>
        onChange(previous => ({ ...previous, quietHours: { ...previous.quietHours, ...patch } }));
    const quiet = splitFlap.quietHours;

    const removeFlap = (index: number) => {
        if (!active) return;
        onChange(previous => setCharsetFlaps(previous, active.name, active.flaps.filter((_, i) => i !== index)));
    };

    const calibratedAt = formatTimestamp(splitFlap.calibration.calibratedAt);
    const page = SETTINGS_PAGES.splitflap;
    const rowCount = splitFlap.rows.length;
    const defaultSet = splitFlap.charsets.find(set => set.name === DEFAULT_CHARSET_NAME);
    // Adding and removing a set write config.json straight away and reload it,
    // which would throw away edits not yet saved.
    const unsavedReason = changes.length > 0 ? 'Save or discard the changes above first.' : null;
    const showing = live?.showing ?? null;
    const port = live?.port ?? (savedSplitFlap.port.trim() || 'auto-detect');
    const lastWrite = live?.last_write_at ? formatTimestamp(live.last_write_at) : null;
    const blockedReason = hardwareBlocked(savedSplitFlap.enabled, live);
    const calibrating = live?.calibrating ?? false;
    const connection = !savedSplitFlap.enabled
        ? 'Disabled'
        : live?.connected
          ? 'Connected'
          : live?.connected === false
            ? 'Not Connected'
            : 'Not Running';

    return (
        <div className="am-page">
            <PageHeader breadcrumb={page.breadcrumb} title={page.title} description={page.description}>
                <SaveBar
                    changeCount={changes.length}
                    canSave={canSave}
                    saving={saving}
                    blockedReason={blocked ? 'Fix the highlighted fields first.' : changes.length === 0 ? 'No unsaved changes.' : undefined}
                    onSave={onSave}
                    onDiscard={onDiscard}
                />
            </PageHeader>

            {errors.general.length > 0 && (
                <Notice tone="fault" title="Cannot Be Saved Yet">
                    {errors.general.map(message => (
                        <span key={message} className="block">
                            {message}
                        </span>
                    ))}
                </Notice>
            )}
            {warnings.map(message => (
                <Notice key={message} tone="caution">
                    {message}
                </Notice>
            ))}

            <Panel
                title="On the Flaps Now"
                icon={SquareSplitVertical}
                meta={[connection, port, live?.firmware, `${savedSplitFlap.modules.length} modules`].filter(Boolean).join(' · ')}
            >
                {showing ? (
                    <div className="ax-flaps" aria-label="What the flaps show now">
                        {showing.map((row, rowIndex) => (
                            <div key={rowIndex} className="ax-flaps__row">
                                {row.map((token, offset) => (
                                    <span
                                        key={offset}
                                        className={cx('ax-flaps__tile', token.length > 1 ? 'ax-flaps__tile--symbol micro' : 'readout')}
                                        title={token.length > 1 ? `Symbol flap ${flapLabel(token)}` : undefined}
                                    >
                                        {token.length > 1 ? token : flapLabel(token)}
                                    </span>
                                ))}
                            </div>
                        ))}
                    </div>
                ) : (
                    spans.length > 0 && (
                        <div className="ax-flaps" aria-hidden="true">
                            {spans.map((span, row) => (
                                <div key={row} className="ax-flaps__row">
                                    {Array.from({ length: span.length }, (_, offset) => (
                                        <span key={offset} className="ax-flaps__tile ax-flaps__tile--empty readout">
                                            —
                                        </span>
                                    ))}
                                </div>
                            ))}
                        </div>
                    )
                )}
                {showing ? (
                    <p className="helper mt-3 text-ink-muted">
                        As the modules report it{lastWrite ? `, last written ${lastWrite}` : ''}
                        {calibrating ? '. Calibrating: writes wait until it finishes.' : '.'}
                    </p>
                ) : (
                    <Notice tone={savedSplitFlap.enabled && live ? 'caution' : 'info'}>
                        {notShowingReason(savedSplitFlap.enabled, live)}
                    </Notice>
                )}
            </Panel>

            <Panel title="Hardware" icon={Cpu}>
                <FieldRow first align="center" label="Display Enabled" help="Off leaves the modules alone and writes nothing.">
                    <Switch label="Display enabled" checked={splitFlap.enabled} onChange={enabled => onChange(previous => ({ ...previous, enabled }))} />
                </FieldRow>
                <FieldRow label="Serial Port" help="Blank means auto-detect, which is the default." htmlFor="splitflap-port">
                    <TextField
                        id="splitflap-port"
                        width="md"
                        placeholder="Auto-detect"
                        list={ports.length > 0 ? 'splitflap-ports' : undefined}
                        value={splitFlap.port}
                        onChange={event => {
                            const next = event.target.value;
                            onChange(previous => ({ ...previous, port: next }));
                        }}
                    />
                    {ports.length > 0 && (
                        <datalist id="splitflap-ports">
                            {ports.map(candidate => (
                                <option key={candidate.device} value={candidate.device}>
                                    {candidate.description ?? ''}
                                </option>
                            ))}
                        </datalist>
                    )}
                    <Hint>
                        Suggests the ports the service can see. A path like <span className="code">/dev/ttyUSB0</span> pins it; blank lets
                        the service find the board.
                    </Hint>
                </FieldRow>
                <FieldRow label="Test the Display" help="Runs immediately; nothing is saved.">
                    <div className="mb-3 flex flex-wrap gap-3">
                        <Button
                            icon={RefreshCw}
                            busy={running === 'rehome'}
                            disabled={running !== null || !!blockedReason}
                            title={blockedReason ?? undefined}
                            onClick={() => runTest({ test: 'rehome' })}
                        >
                            Re-home All
                        </Button>
                        <Button
                            icon={Activity}
                            busy={running === 'cycle'}
                            disabled={running !== null || !!blockedReason}
                            title={blockedReason ?? undefined}
                            onClick={() => runTest({ test: 'cycle' })}
                        >
                            Cycle Every Flap
                        </Button>
                        <Button
                            icon={Terminal}
                            busy={running === 'text'}
                            disabled={running !== null || !!blockedReason}
                            title={blockedReason ?? undefined}
                            onClick={() => setAskText(true)}
                        >
                            Show Text…
                        </Button>
                    </div>
                    {missingFlaps.length > 0 && (
                        <Hint tone="caution">
                            {`Not on the flaps where they landed: ${missingFlaps.map(flapLabel).join(', ')}. Those modules show their set's fallback flap or stay where they are.`}
                        </Hint>
                    )}
                    <Hint>
                        {blockedReason ??
                            'A test holds the flaps for half a minute, and Show Text for a minute, before the display goes back to what it was showing.'}
                    </Hint>
                </FieldRow>
            </Panel>

            <Panel
                title="Rows and Character Sets"
                icon={SquareSplitVertical}
                meta={`${splitFlap.modules.length} flaps across ${rowCount} ${rowCount === 1 ? 'row' : 'rows'}`}
            >
                <FieldRow
                    first
                    label="Rows"
                    help="Top to bottom, as they are stacked on the frame. Each flap carries the set its spool is loaded with, and under it the Chainlink channel it is wired to. A channel can only belong to one flap."
                >
                    <div className="flex flex-col gap-3">
                        {spans.map((span, rowIndex) => {
                            const wholeRow = rowCharset(splitFlap, rowIndex);
                            return (
                                <div key={rowIndex} className="ax-flaprow">
                                    <div className="ax-flaprow__head">
                                        <span className="label text-ink">Row {rowIndex + 1}</span>
                                        <TextField
                                            label={`Modules in row ${rowIndex + 1}`}
                                            hideLabel
                                            width="sm"
                                            unit="modules"
                                            type="number"
                                            min={1}
                                            value={numberValue(splitFlap.rows[rowIndex] ?? span.length)}
                                            invalid={!!errors.rows[rowIndex]}
                                            onChange={event => {
                                                const length = Number(event.target.value);
                                                if (!Number.isFinite(length)) return;
                                                onChange(previous => setRowLength(previous, rowIndex, length));
                                            }}
                                        />
                                        <span className="flex-1" />
                                        <label className="helper flex items-center gap-2 text-ink-muted">
                                            Whole Row
                                            <Select
                                                size="sm"
                                                className="min-w-28"
                                                aria-label={`Character set for every module in row ${rowIndex + 1}`}
                                                value={wholeRow ?? ''}
                                                onChange={event => {
                                                    const charset = event.target.value;
                                                    if (charset) onChange(previous => setRowCharset(previous, rowIndex, charset));
                                                }}
                                            >
                                                {wholeRow === null && (
                                                    <option value="" disabled>
                                                        Mixed
                                                    </option>
                                                )}
                                                {names.map(name => (
                                                    <option key={name} value={name}>
                                                        {name}
                                                    </option>
                                                ))}
                                            </Select>
                                        </label>
                                        <Button
                                            variant="ghost"
                                            size="sm"
                                            icon={Trash2}
                                            iconOnly
                                            aria-label={`Remove row ${rowIndex + 1}`}
                                            title={rowCount <= 1 ? 'The display needs at least one row.' : 'Remove row — its flaps join the row above.'}
                                            disabled={rowCount <= 1}
                                            onClick={() => onChange(previous => removeRow(previous, rowIndex))}
                                        />
                                    </div>
                                    <Hint tone="fault">{errors.rows[rowIndex]}</Hint>
                                    <div className="ax-flaprow__grid">
                                        {Array.from({ length: span.length }, (_, offset) => {
                                            const index = span.start + offset;
                                            const module = splitFlap.modules[index];
                                            if (!module) return null;
                                            return (
                                                <div key={index} className="ax-flaprow__flap">
                                                    <span className="micro text-center text-ink-muted">Flap {index + 1}</span>
                                                    <Select
                                                        size="sm"
                                                        className="w-full"
                                                        aria-label={`Character set for flap ${index + 1}`}
                                                        value={module.charset}
                                                        onChange={event => {
                                                            const charset = event.target.value;
                                                            onChange(previous => setModule(previous, index, { charset }));
                                                        }}
                                                    >
                                                        {!names.includes(module.charset) && <option value={module.charset}>{module.charset}</option>}
                                                        {names.map(name => (
                                                            <option key={name} value={name}>
                                                                {name}
                                                            </option>
                                                        ))}
                                                    </Select>
                                                    <TextField
                                                        label={`Channel for flap ${index + 1}`}
                                                        hideLabel
                                                        width="full"
                                                        compact
                                                        type="number"
                                                        value={numberValue(module.channel)}
                                                        invalid={!!errors.modules[index]}
                                                        title={errors.modules[index]}
                                                        onChange={event => {
                                                            const channel = parseNumberInput(event.target.value);
                                                            onChange(previous => setModule(previous, index, { channel }));
                                                        }}
                                                    />
                                                </div>
                                            );
                                        })}
                                    </div>
                                    <p className="micro ax-flaprow__legend">character set · channel</p>
                                </div>
                            );
                        })}

                        {Object.entries(errors.modules).map(([index, message]) => (
                            <Hint key={index} tone="fault">{`Flap ${Number(index) + 1}: ${message}`}</Hint>
                        ))}

                        <div className="flex flex-wrap items-center gap-3">
                            <Button icon={Plus} onClick={() => onChange(addRow)}>
                                Add Row
                            </Button>
                            <span className="helper min-w-60 flex-1 text-ink-muted">
                                A new row starts on <span className="code">default</span> throughout, taking the next free channels. Removing a
                                row hands its flaps back to the row above.
                            </span>
                        </div>
                    </div>
                </FieldRow>

                <FieldRow
                    label="Sets"
                    help="default is required. Every set holds the same number of flaps: the firmware has one NUM_FLAPS for all modules."
                >
                    <div className="flex flex-col gap-2">
                        {splitFlap.charsets.map(set => {
                            const editing = active?.name === set.name;
                            return (
                                <div key={set.name} className="ax-charset" data-editing={editing ? 'true' : 'false'}>
                                    <span className="readout ax-charset__name">{set.name}</span>
                                    <span className="helper ax-charset__meta">{set.flaps.length} flaps</span>
                                    <span className="helper ax-charset__meta">used by {usage[set.name] ?? 0}</span>
                                    <Button
                                        size="sm"
                                        variant={editing ? 'ghost' : 'secondary'}
                                        aria-pressed={editing}
                                        onClick={() => {
                                            setSelectedSet(set.name);
                                            setBulkText('');
                                        }}
                                    >
                                        {editing ? 'Editing' : 'Edit'}
                                    </Button>
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        icon={Trash2}
                                        iconOnly
                                        disabled={set.name === DEFAULT_CHARSET_NAME || (usage[set.name] ?? 0) > 0 || !!unsavedReason || running !== null}
                                        aria-label={`Remove ${set.name} set`}
                                        title={
                                            set.name === DEFAULT_CHARSET_NAME
                                                ? 'The default set is required.'
                                                : (usage[set.name] ?? 0) > 0
                                                  ? 'Flaps still use this set.'
                                                  : (unsavedReason ?? 'Remove this set')
                                        }
                                        onClick={() => setPendingDelete(set.name)}
                                    />
                                </div>
                            );
                        })}

                        {Object.entries(errors.charsets).map(([name, message]) => (
                            <Hint key={name} tone="fault">{`${name}: ${message}`}</Hint>
                        ))}

                        <div className="flex">
                            <Button
                                icon={Plus}
                                busy={running === 'charset'}
                                disabled={!!unsavedReason || running !== null}
                                title={unsavedReason ?? undefined}
                                onClick={() => setAskCharset(true)}
                            >
                                Add Character Set
                            </Button>
                        </div>
                        <Hint>
                            Adding and removing a set are written to the service straight away, so other edits have to be saved or discarded
                            first. A new set starts as a copy of <span className="code">{DEFAULT_CHARSET_NAME}</span>; a set can only be removed
                            once no flap uses it.
                        </Hint>
                    </div>
                </FieldRow>

                {active && (
                    <FieldRow
                        label={`Flaps in ${active.name}`}
                        help="In spool order. Index 0 is the home flap — the one a module shows after homing."
                    >
                        <div className="ax-chips">
                            {active.flaps.length === 0 && <span className="helper text-ink-muted">This set has no flaps, so it cannot be saved.</span>}
                            {active.flaps.slice(0, CHIP_LIMIT).map((token, index) => (
                                <span key={`${token}-${index}`} className={cx('ax-chip micro', index === 0 && 'ax-chip--home')}>
                                    {flapLabel(token)}
                                    {index === 0 ? (
                                        <span className="ax-chip__home">home</span>
                                    ) : (
                                        <button
                                            type="button"
                                            className="ax-chip__remove"
                                            aria-label={`Remove flap ${flapLabel(token)}`}
                                            onClick={() => removeFlap(index)}
                                        >
                                            <Icon icon={X} size={12} />
                                        </button>
                                    )}
                                </span>
                            ))}
                            {active.flaps.length > CHIP_LIMIT && (
                                <span className="ax-chip ax-chip--more micro">+ {active.flaps.length - CHIP_LIMIT} more</span>
                            )}
                        </div>

                        <label htmlFor="flap-bulk" className="label mt-4 mb-1 block">
                            Type the Whole Spool in One Go
                        </label>
                        <textarea
                            id="flap-bulk"
                            rows={3}
                            value={bulkText}
                            onChange={event => setBulkText(event.target.value)}
                            placeholder={formatFlapTokens(active.flaps.slice(1, 9))}
                            aria-invalid={!!parsed.error || undefined}
                            className={cx('am-textarea code', parsed.error && 'am-textarea--invalid')}
                        />
                        <div className="mt-3 flex flex-wrap items-center gap-3">
                            <Button
                                variant="primary"
                                icon={Plus}
                                onClick={appendFlaps}
                                disabled={!!parsed.error || parsed.tokens.length === 0}
                                title={parsed.error ?? (parsed.tokens.length === 0 ? 'Nothing to add.' : undefined)}
                            >
                                Add Flaps
                            </Button>
                            <Button variant="danger-ghost" icon={Trash2} onClick={() => setConfirmClear(true)} disabled={active.flaps.length === 0}>
                                Clear All
                            </Button>
                            {parsed.error ? (
                                <span className="helper text-fault">{parsed.error}</span>
                            ) : (
                                bulkText && (
                                    <span className="micro text-signal">
                                        Parses to {parsed.tokens.length} {parsed.tokens.length === 1 ? 'flap' : 'flaps'}
                                    </span>
                                )
                            )}
                        </div>
                        <Hint className="mt-3">
                            Anything inside braces is one symbol flap — <span className="code">{'{ACA}'}</span> — and everything outside is
                            read one character at a time, so <span className="code">{'{ACA}AB'}</span> is three flaps. Spaces count; write{' '}
                            <span className="code">{'{{'}</span> for a literal brace. Add Flaps appends to the end of the spool, so pasting
                            replaces nothing; to reorder, clear the set and type it again.
                        </Hint>
                    </FieldRow>
                )}

                {active && (
                    <FieldRow label="Fallback Flap" help={`Shown when text asks ${active.name} for something it does not carry.`}>
                        <Select
                            mono={false}
                            aria-label={`Fallback flap for ${active.name}`}
                            className="w-full max-w-[var(--field-width-md)]"
                            value={active.fallback ?? ''}
                            onChange={event => {
                                const value = event.target.value;
                                onChange(previous => setCharsetFallback(previous, active.name, value === '' ? null : value));
                            }}
                        >
                            <option value="">Chosen by the Service</option>
                            {[...new Set(active.flaps)].map(token => (
                                <option key={token} value={token}>
                                    {flapLabel(token)}
                                </option>
                            ))}
                        </Select>
                        <Hint>
                            The service chooses the blank flap when the set has one; without one, the module stays where it is. Removing the
                            chosen flap from the set hands the choice back to the service.
                        </Hint>
                    </FieldRow>
                )}

                <p className="helper border-t border-border-subtle pt-4 text-ink-muted">
                    Flap order is what text is laid out across — flap 1 is the leftmost of the top row — while the channel is how that flap
                    is wired. A wrong channel is the one mistake on this page that fails silently, by addressing a module that looks fine,
                    so duplicates and out-of-range values are refused here rather than written.
                </p>
            </Panel>

            <Panel
                title="Quiet Hours"
                icon={MoonStar}
                meta="splitflap.quiet_hours.*"
                description="The modules are audible from the next room. Inside the window the service keeps tracking and the dashboard keeps updating — only the flaps hold still."
            >
                {live?.quiet && (
                    <div className="mb-4">
                        <Notice tone="info">{`Quiet now: the flaps hold still until ${savedSplitFlap.quietHours.end}.`}</Notice>
                    </div>
                )}
                <FieldRow first align="center" label="Quiet Hours" help="Hold the flaps still every night in the window below.">
                    <Switch label="Quiet hours" checked={quiet.enabled} onChange={enabled => setQuiet({ enabled })} />
                </FieldRow>
                <FieldRow label="Window" help="The Pi's local time, on the 24-hour clock. A window can run past midnight.">
                    <div className="flex flex-wrap items-start gap-3">
                        <TextField
                            label="From"
                            width="sm"
                            inputMode="numeric"
                            maxLength={5}
                            placeholder="22:00"
                            disabled={!quiet.enabled}
                            value={quiet.start}
                            error={errors.quietHours.start}
                            onChange={event => setQuiet({ start: event.target.value })}
                        />
                        <TextField
                            label="Until"
                            width="sm"
                            inputMode="numeric"
                            maxLength={5}
                            placeholder="07:00"
                            disabled={!quiet.enabled}
                            value={quiet.end}
                            error={errors.quietHours.end}
                            onChange={event => setQuiet({ end: event.target.value })}
                        />
                    </div>
                </FieldRow>
                <FieldRow label="Nights" help="A window belongs to the night it opens on: 22:00 Friday to 07:00 Saturday is Friday's.">
                    <div role="group" aria-label="Nights quiet hours apply" className="am-seg am-seg--sm">
                        {WEEKDAYS.map(day => {
                            const on = quiet.days.includes(day);
                            return (
                                <button
                                    key={day}
                                    type="button"
                                    aria-pressed={on}
                                    disabled={!quiet.enabled}
                                    className="am-seg__opt label"
                                    onClick={() =>
                                        setQuiet({ days: WEEKDAYS.filter(candidate => (candidate === day ? !on : quiet.days.includes(candidate))) })
                                    }
                                >
                                    {NIGHT_LABEL[day]}
                                </button>
                            );
                        })}
                    </div>
                    <Hint tone="fault">{errors.quietHours.days}</Hint>
                </FieldRow>
                <FieldRow
                    align="center"
                    label="Blank the Flaps"
                    help="Turn every flap to blank as the window opens. Off leaves the last aircraft up all night."
                >
                    <Switch label="Blank the flaps" checked={quiet.blank} disabled={!quiet.enabled} onChange={blank => setQuiet({ blank })} />
                </FieldRow>
                <Hint>
                    Tests from this page still run inside the window. Calibration, and the homing pass the firmware does when it powers up, are
                    not held either.
                </Hint>
            </Panel>

            <Panel title="Reliability" icon={RefreshCw} meta="splitflap.auto_rehome.*">
                <FieldRow first align="center" label="Auto Re-home" help="Recover a module that has lost its home sensor.">
                    <Switch
                        label="Auto re-home"
                        checked={splitFlap.autoRehome.enabled}
                        onChange={enabled => onChange(previous => ({ ...previous, autoRehome: { ...previous.autoRehome, enabled } }))}
                    />
                </FieldRow>
                <FieldRow label="Limits" help="Per module: at most this many attempts in the window, at least the backoff apart.">
                    <div className="flex flex-wrap gap-3">
                        {(
                            [
                                ['maxAttempts', 'Attempts', 1, undefined],
                                ['windowSeconds', 'Window', 1, 's'],
                                ['backoffSeconds', 'Backoff', 0, 's'],
                            ] as const
                        ).map(([key, label, min, unit]) => (
                            <TextField
                                key={key}
                                label={label}
                                width="sm"
                                unit={unit}
                                type="number"
                                min={min}
                                disabled={!splitFlap.autoRehome.enabled}
                                value={numberValue(splitFlap.autoRehome[key])}
                                error={errors.autoRehome[key]}
                                onChange={event => {
                                    const value = parseNumberInput(event.target.value);
                                    onChange(previous => ({ ...previous, autoRehome: { ...previous.autoRehome, [key]: value } }));
                                }}
                            />
                        ))}
                    </div>
                </FieldRow>
                <FieldRow label="Module Health" help="Which modules homed, re-homed or gave up, since the service started.">
                    {health.length > 0 ? (
                        <div className="flex flex-wrap gap-2">
                            {health.map(module => (
                                <Tag key={module.index} shape={MODULE_STATE[module.state].shape} title={moduleTitle(module)}>
                                    {`Flap ${module.index + 1} · ${MODULE_STATE[module.state].text}`}
                                </Tag>
                            ))}
                        </div>
                    ) : (
                        <span className="helper text-ink-muted">Reported once the service is driving the display.</span>
                    )}
                    {health.some(module => module.state === 'gave_up') && (
                        <Hint tone="caution" className="mt-3">
                            A module that gave up is left alone until Re-home All. Check it for a jammed flap, or its sensor and magnet, first.
                        </Hint>
                    )}
                </FieldRow>
            </Panel>

            <Panel title="Calibration" icon={Wrench} meta="splitflap.calibration.*">
                <FieldRow first label="Home Offsets" help="Measured once per build; this is what stops the service redoing it on every boot.">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                        <span className="flex flex-col gap-1">
                            {calibrating ? (
                                <StatusIndicator state="info">Calibrating</StatusIndicator>
                            ) : (
                                <StatusIndicator state={splitFlap.calibration.calibrated ? 'nominal' : 'caution'}>
                                    {splitFlap.calibration.calibrated ? 'Calibrated' : 'Not Calibrated'}
                                </StatusIndicator>
                            )}
                            {splitFlap.calibration.calibrated && (
                                <span className="code text-ink-muted">{calibratedAt ? `Measured ${calibratedAt}` : 'Measured, date not recorded'}</span>
                            )}
                        </span>
                        <span className="flex gap-3">
                            <Button
                                variant="danger"
                                busy={running === 'calibrate' || calibrating}
                                disabled={running !== null || !!blockedReason}
                                title={blockedReason ?? undefined}
                                onClick={() => setConfirmCalibrate(true)}
                            >
                                Re-run Calibration
                            </Button>
                            <Button
                                variant="danger-ghost"
                                disabled={!splitFlap.calibration.calibrated}
                                title={
                                    splitFlap.calibration.calibrated
                                        ? 'Clear the saved calibration so the service measures again.'
                                        : 'Nothing is calibrated.'
                                }
                                onClick={() => setConfirmForget(true)}
                            >
                                Forget
                            </Button>
                        </span>
                    </div>
                    <Hint className="mt-3">
                        Forgetting writes <span className="code">splitflap.calibration.calibrated</span> straight away — it is not part of
                        the save above — and the service measures offsets again on its next start.
                    </Hint>
                </FieldRow>
            </Panel>

            <p className="helper am-footnote">
                Rows, channels, charsets, fallbacks, auto re-home, quiet hours, port, enabled and calibration all exist under{' '}
                <span className="code">splitflap</span> in the service config, written with dotted keys. A flap is saved as{' '}
                <span className="code">{'{"channel": 0, "charset": "logos"}'}</span> in list order, and a set's flaps as a list, so a symbol
                flap stays one flap.
            </p>

            <ConfirmDialog
                open={confirmClear}
                destructive
                title={`Clear every flap in ${active?.name ?? 'this set'}?`}
                description="A set with no flaps cannot be saved, so the page will refuse to save until flaps are typed back in. Nothing is written to the service until you save."
                confirmLabel="Clear Flaps"
                onConfirm={() => {
                    setConfirmClear(false);
                    if (active) onChange(previous => setCharsetFlaps(previous, active.name, []));
                }}
                onCancel={() => setConfirmClear(false)}
            />

            <PromptDialog
                open={askText}
                title="Show text on the flaps?"
                description="Lays the text out from the leftmost flap of the top row and holds it there for a minute. Then the display goes back to what it was showing."
                label="Text"
                placeholder="HELLO {ACA}"
                confirmLabel="Show Text"
                onConfirm={text => {
                    setAskText(false);
                    runTest({ test: 'text', text });
                }}
                onCancel={() => setAskText(false)}
            />

            <PromptDialog
                open={askCharset}
                title="Add a character set?"
                description={`Starts as a copy of ${DEFAULT_CHARSET_NAME}, written straight to the service config. Edit its flaps afterwards.`}
                label="Name"
                placeholder="logos"
                confirmLabel="Add Set"
                validate={name =>
                    !CHARSET_NAME.test(name)
                        ? 'Letters, digits, - and _ only, up to 32.'
                        : name.startsWith('_')
                          ? 'The service reads a name starting with _ as a set that is commented out.'
                          : names.includes(name)
                            ? 'A set with this name already exists.'
                            : null
                }
                onConfirm={name => {
                    setAskCharset(false);
                    void run('charset', () => createCharset(name, defaultSet?.flaps ?? []), 'Character set added', 'Character set not added', () => {
                        setSelectedSet(name);
                        onReload();
                    });
                }}
                onCancel={() => setAskCharset(false)}
            />

            <ConfirmDialog
                open={pendingDelete !== null}
                destructive
                title={`Remove the ${pendingDelete ?? ''} set?`}
                description="It is deleted from the service config straight away. No flap uses it, so the display does not change."
                confirmLabel="Remove Set"
                onConfirm={() => {
                    const name = pendingDelete;
                    setPendingDelete(null);
                    if (!name) return;
                    void run('charset', () => deleteCharset(name), 'Character set removed', 'Character set not removed', () => {
                        setSelectedSet(DEFAULT_CHARSET_NAME);
                        onReload();
                    });
                }}
                onCancel={() => setPendingDelete(null)}
            />

            <ConfirmDialog
                open={confirmCalibrate}
                destructive
                title="Re-run calibration?"
                description="The display stops while every module goes through a full homing pass and its offset is measured again. Tracking carries on; the flaps come back when it finishes."
                confirmLabel="Re-run Calibration"
                onConfirm={() => {
                    setConfirmCalibrate(false);
                    void run('calibrate', calibrate, 'Calibration started', 'Calibration not started');
                }}
                onCancel={() => setConfirmCalibrate(false)}
            />

            <ConfirmDialog
                open={confirmForget}
                destructive
                title="Forget the saved calibration?"
                description="The service measures home offsets again the next time it starts the display, which takes the flaps through a full homing pass. The offsets live in the controller's flash; this only clears the note that says they were measured."
                confirmLabel="Forget Calibration"
                onConfirm={() => {
                    setConfirmForget(false);
                    onForgetCalibration();
                }}
                onCancel={() => setConfirmForget(false)}
            />
        </div>
    );
}
