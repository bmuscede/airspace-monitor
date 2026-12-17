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
    SaveBar,
    Select,
    StatusIndicator,
    Switch,
    TextField,
} from '../../components/ui';
import { cx } from '../../lib/cx';
import { numberValue, parseNumberInput } from '../../lib/forms';
import {
    DEFAULT_CHARSET_NAME,
    addRow,
    charsetUsage,
    flapLabel,
    formatFlapTokens,
    hasSplitFlapErrors,
    parseFlapTokens,
    removeRow,
    rowCharset,
    rowSpans,
    setCharsetFlaps,
    setModule,
    setRowCharset,
    setRowLength,
    splitFlapChanges,
    splitFlapWarnings,
    validateSplitFlap,
} from '../../lib/splitflap';
import type { SplitFlapConfig } from '../../types';
import { SETTINGS_PAGES } from './pages';

interface SplitFlapSettingsProps {
    splitFlap: SplitFlapConfig;
    savedSplitFlap: SplitFlapConfig;
    onChange: (updater: (previous: SplitFlapConfig) => SplitFlapConfig) => void;
    onDiscard: () => void;
    onSave: () => void;
    saving: boolean;
    /** Clears splitflap.calibration so the service measures offsets again. */
    onForgetCalibration: () => void;
}

const CHIP_LIMIT = 24;
const NO_ENDPOINT = 'No endpoint for this yet.';

function formatTimestamp(seconds: number): string | null {
    if (!Number.isFinite(seconds) || seconds <= 0) return null;
    const date = new Date(seconds * 1000);
    const day = date.toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
    const time = date.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
    return `${day}, ${time}`;
}

export default function SplitFlapSettings({
    splitFlap,
    savedSplitFlap,
    onChange,
    onDiscard,
    onSave,
    saving,
    onForgetCalibration,
}: SplitFlapSettingsProps) {
    const [selectedSet, setSelectedSet] = useState(DEFAULT_CHARSET_NAME);
    const [bulkText, setBulkText] = useState('');
    const [confirmClear, setConfirmClear] = useState(false);
    const [confirmForget, setConfirmForget] = useState(false);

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

    const removeFlap = (index: number) => {
        if (!active) return;
        onChange(previous => setCharsetFlaps(previous, active.name, active.flaps.filter((_, i) => i !== index)));
    };

    const calibratedAt = formatTimestamp(splitFlap.calibration.calibratedAt);
    const page = SETTINGS_PAGES.splitflap;
    const rowCount = splitFlap.rows.length;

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
                meta={`${splitFlap.enabled ? 'Enabled' : 'Disabled'} · ${splitFlap.port.trim() || 'auto-detect'} · ${splitFlap.modules.length} modules`}
            >
                {/* TODO: API call to fetch the split-flap's live state (what the flaps show, firmware version, resolved serial port, last write, connection) required. Until then this draws the configured shape. */}
                {spans.length > 0 && (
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
                )}
                <Notice stub>
                    The flaps the display is actually showing, its firmware version, the port it settled on and when it last wrote are
                    not reported by the service yet. What is drawn above is the configured shape, not live hardware.
                </Notice>
            </Panel>

            <Panel title="Hardware" icon={Cpu}>
                <FieldRow first align="center" label="Display Enabled" help="Off leaves the modules alone and writes nothing.">
                    <Switch label="Display enabled" checked={splitFlap.enabled} onChange={enabled => onChange(previous => ({ ...previous, enabled }))} />
                </FieldRow>
                <FieldRow label="Serial Port" help="Blank means auto-detect, which is the default." htmlFor="splitflap-port">
                    {/* TODO: API call to fetch the serial ports the service can see required, so this can be a list rather than free text. */}
                    <TextField
                        id="splitflap-port"
                        width="md"
                        placeholder="Auto-detect"
                        value={splitFlap.port}
                        onChange={event => {
                            const port = event.target.value;
                            onChange(previous => ({ ...previous, port }));
                        }}
                    />
                    <Hint>
                        Typed rather than picked: the service has no endpoint that lists serial ports. A path like{' '}
                        <span className="code">/dev/ttyUSB0</span> pins it; blank lets the service find the board.
                    </Hint>
                </FieldRow>
                <FieldRow label="Test the Display" help="Would run immediately; nothing is saved.">
                    {/* TODO: API call to run the display tests (re-home all, cycle every flap, show text) required; today they are splitflap.calibrate subcommands. */}
                    <div className="mb-3 flex flex-wrap gap-3">
                        <Button icon={RefreshCw} disabled title={NO_ENDPOINT}>
                            Re-home All
                        </Button>
                        <Button icon={Activity} disabled title={NO_ENDPOINT}>
                            Cycle Every Flap
                        </Button>
                        <Button icon={Terminal} disabled title={NO_ENDPOINT}>
                            Show Text…
                        </Button>
                    </div>
                    <Notice stub>
                        These are <span className="code">splitflap.calibrate</span> subcommands today, and running one needs the service to
                        hand over the serial port.
                    </Notice>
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
                                    {/* TODO: API call to delete a character set required; POST /api/config only sets keys the service already defines. */}
                                    <Button
                                        variant="ghost"
                                        size="sm"
                                        icon={Trash2}
                                        iconOnly
                                        disabled
                                        aria-label={`Remove ${set.name} set`}
                                        title={
                                            set.name === DEFAULT_CHARSET_NAME
                                                ? 'The default set is required.'
                                                : 'Removing a set needs an endpoint that can delete a config key.'
                                        }
                                    />
                                </div>
                            );
                        })}

                        {Object.entries(errors.charsets).map(([name, message]) => (
                            <Hint key={name} tone="fault">{`${name}: ${message}`}</Hint>
                        ))}

                        {/* TODO: API call to create a character set required; a set the service has never seen is dropped as ignored. */}
                        <div className="flex">
                            <Button icon={Plus} disabled title="A set the service has never seen cannot be saved yet.">
                                Add Character Set
                            </Button>
                        </div>
                        <Notice stub>
                            Sets can be edited but not added or removed. <span className="code">POST /api/config</span> only sets keys the
                            service already defines, so a new set would look saved and do nothing.
                        </Notice>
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
                        {/* TODO: API call to save a per-set fallback flap required; splitflap.charsets.<name>.fallback is not a key the service defines. */}
                        <Select
                            mono={false}
                            disabled
                            aria-label="Fallback flap"
                            title="The service has no fallback key to write to yet."
                            className="w-full max-w-[var(--field-width-md)]"
                            value=""
                        >
                            <option value="">{active.fallback === null ? 'Chosen by the service' : flapLabel(active.fallback)}</option>
                        </Select>
                        <Hint>Disabled: the service works the fallback out itself and has no config key for it.</Hint>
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
                description="The modules are audible from the next room. Inside the window the service would keep tracking and the dashboard would keep updating — only the flaps hold still."
            >
                {/* TODO: API call to save quiet hours required: six new splitflap.quiet_hours.* config keys, and a hardware cycle that honours the window. */}
                <Notice stub>
                    Quiet hours need six new <span className="code">splitflap.quiet_hours.*</span> config keys and a hardware cycle that
                    honours the window. The service has neither, and saving them now would be dropped as ignored.
                </Notice>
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
                <FieldRow label="Module Health" help="Which modules homed, re-homed or gave up.">
                    {/* TODO: API call to fetch per-module split-flap health (homed, re-homed, gave up) required. */}
                    <Notice stub>The driver knows which modules re-homed and which gave up, but no endpoint returns it.</Notice>
                </FieldRow>
            </Panel>

            <Panel title="Calibration" icon={Wrench} meta="splitflap.calibration.*">
                <FieldRow first label="Home Offsets" help="Measured once per build; this is what stops the service redoing it on every boot.">
                    <div className="flex flex-wrap items-center justify-between gap-4">
                        <span className="flex flex-col gap-1">
                            <StatusIndicator state={splitFlap.calibration.calibrated ? 'nominal' : 'caution'}>
                                {splitFlap.calibration.calibrated ? 'Calibrated' : 'Not Calibrated'}
                            </StatusIndicator>
                            {splitFlap.calibration.calibrated && (
                                <span className="code text-ink-muted">{calibratedAt ? `Measured ${calibratedAt}` : 'Measured, date not recorded'}</span>
                            )}
                        </span>
                        <span className="flex gap-3">
                            {/* TODO: API call to re-run split-flap calibration required; it runs with the service stopped and holding no serial port. */}
                            <Button
                                variant="danger"
                                disabled
                                title="Calibration has to run with the service stopped; there is no endpoint for it yet."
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
                Rows, channels, charsets, auto re-home, port, enabled and calibration all exist under{' '}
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
