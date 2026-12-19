import { useCallback, useState } from 'react';
import { Plus, RefreshCw, Server, Trash2, Wifi } from 'lucide-react';
import {
    Button,
    ConfirmDialog,
    EmptyState,
    FieldRow,
    Icon,
    Notice,
    PageHeader,
    Panel,
    ReadOnlyGrid,
    Tag,
    TextField,
} from '../../components/ui';
import { fetchNetworkLink, fetchVisibleNetworks } from '../../api/network';
import type { NetworkLink, VisibleNetwork } from '../../api/types';
import { useApi } from '../../lib/useApi';
import type { WifiNetwork } from '../../types';
import { SETTINGS_PAGES } from './pages';

interface NetworkSettingsProps {
    networks: WifiNetwork[];
    loading: boolean;
    /** The last /api/wifi read failed, so the list below may be stale or empty. */
    failed: boolean;
    busy: boolean;
    onReload: () => void;
    onAdd: (ssid: string, password: string) => Promise<boolean>;
    onRemove: (ssid: string) => Promise<boolean>;
}

/** A saved network's tag: connected, in range, out of range, or not known when the scan heard nothing. */
function NetworkTag({ ssid, link, visible }: { ssid: string; link: NetworkLink | undefined; visible: VisibleNetwork[] | undefined }) {
    if (link?.ssid === ssid) {
        return (
            <Tag tone="signal" shape="nominal">
                Connected
            </Tag>
        );
    }
    if (visible && visible.length > 0) {
        return visible.some(network => network.ssid === ssid) ? (
            <Tag shape="nominal">In Range</Tag>
        ) : (
            <Tag shape="unknown">Out of Range</Tag>
        );
    }
    return (
        <Tag shape="unknown" title="Whether this network is in range is not reported yet.">
            State Unknown
        </Tag>
    );
}

export default function NetworkSettings({ networks, loading, failed, busy, onReload, onAdd, onRemove }: NetworkSettingsProps) {
    const [ssid, setSsid] = useState('');
    const [password, setPassword] = useState('');
    const [pendingRemoval, setPendingRemoval] = useState<WifiNetwork | null>(null);
    const page = SETTINGS_PAGES.network;
    const cannotAdd = !ssid.trim() || busy;
    const loadLink = useCallback((signal: AbortSignal) => fetchNetworkLink(signal), []);
    const loadVisible = useCallback((signal: AbortSignal) => fetchVisibleNetworks(signal), []);
    const link = useApi(loadLink).data;
    const visible = useApi(loadVisible).data;

    const handleAdd = async (event: React.FormEvent) => {
        event.preventDefault();
        const trimmed = ssid.trim();
        if (!trimmed) return;
        if (await onAdd(trimmed, password)) {
            setSsid('');
            setPassword('');
        }
    };

    return (
        <div className="am-page">
            <PageHeader breadcrumb={page.breadcrumb} title={page.title} description={page.description} />

            <Panel title="Connection" icon={Wifi} meta={link?.interface ?? 'wlan0'}>
                <ReadOnlyGrid
                    items={[
                        { label: 'Network', value: link?.ssid ?? null },
                        { label: 'Signal', value: link?.signal_dbm != null ? `${link.signal_dbm} dBm` : null },
                        { label: 'IP Address', value: link?.ip_address ?? null },
                        { label: 'Hostname', value: link?.hostname ?? null },
                        { label: 'Dashboard', value: window.location.origin },
                        { label: 'Interface', value: link ? (link.ssid ? `${link.interface} · Wi-Fi` : link.interface) : null },
                    ]}
                />
                {link && !link.ssid && (
                    <p className="helper am-footnote mt-4">
                        {link.interface.startsWith('wl')
                            ? 'Not on a Wi-Fi network right now. The Pi joins any saved network below that it can hear.'
                            : 'On a wired connection, so the saved Wi-Fi networks below are not in use.'}
                    </p>
                )}
            </Panel>

            <Panel title="Saved Networks" icon={Server} meta="/etc/wpa_supplicant/wpa_supplicant.conf">
                <FieldRow first label="Known Networks" help="In the order the file lists them. The Pi picks whichever it can see.">
                    {failed && (
                        <div className="mb-3">
                            <Notice tone="fault" title="List Not Read">
                                The saved networks could not be read, so what is shown may be out of date. Refresh the list to ask the
                                service again.
                            </Notice>
                        </div>
                    )}
                    <div className="ax-netlist">
                        {networks.map(network => (
                            <div key={network.id} className="ax-netlist__row">
                                <span className="ax-netlist__icon">
                                    <Icon icon={Wifi} />
                                </span>
                                <span className="readout min-w-0 flex-1">{network.ssid}</span>
                                <NetworkTag ssid={network.ssid} link={link} visible={visible} />
                                <Button
                                    variant="ghost"
                                    size="sm"
                                    icon={Trash2}
                                    iconOnly
                                    disabled={busy}
                                    aria-label={`Forget ${network.ssid}`}
                                    title="Forget network"
                                    onClick={() => setPendingRemoval(network)}
                                />
                            </div>
                        ))}
                        {networks.length === 0 &&
                            (loading ? (
                                <EmptyState icon={Wifi} title="Reading Saved Networks">
                                    Asking the service for the networks in wpa_supplicant.conf.
                                </EmptyState>
                            ) : (
                                <EmptyState icon={Wifi} title="No Saved Networks">
                                    Networks added below appear here, in the order the Pi tries them.
                                </EmptyState>
                            ))}
                    </div>
                    <div className="mt-3">
                        <Button icon={RefreshCw} busy={loading} disabled={loading} onClick={onReload}>
                            Refresh List
                        </Button>
                    </div>
                </FieldRow>
                <FieldRow
                    label="Forgetting a Network"
                    help={
                        <>
                            Removal rewrites the file and runs <span className="code">wpa_cli reconfigure</span>, which drops the link for
                            a second or two.
                        </>
                    }
                >
                    <Notice tone="caution" title="This Page Can Go With It">
                        If you forget the network this page arrived over, the dashboard goes with it — the request that removes it travels
                        over that link. Every removal confirms first, and says so when it is the network the Pi is on now.
                    </Notice>
                </FieldRow>
            </Panel>

            <Panel title="Add a Network" icon={Plus} meta="WPA-PSK only">
                <form onSubmit={handleAdd}>
                    <FieldRow first label="Network Name" help="Case-sensitive, exactly as the router broadcasts it." htmlFor="wifi-ssid">
                        <TextField id="wifi-ssid" width="md" placeholder="SSID" value={ssid} onChange={event => setSsid(event.target.value)} />
                    </FieldRow>
                    <FieldRow
                        label="Password"
                        htmlFor="wifi-password"
                        help="Written into wpa_supplicant.conf in the clear, as root. Anyone who can read that file can read the password."
                    >
                        <TextField
                            id="wifi-password"
                            width="md"
                            type="password"
                            placeholder="Password"
                            autoComplete="off"
                            value={password}
                            onChange={event => setPassword(event.target.value)}
                        />
                    </FieldRow>
                    <FieldRow
                        label="Apply"
                        align="center"
                        help={
                            <>
                                Appends the block and runs <span className="code">wpa_cli -i wlan0 reconfigure</span>, so the chip rescans
                                at once.
                            </>
                        }
                    >
                        <div className="flex flex-wrap items-center gap-3">
                            <Button
                                type="submit"
                                variant="primary"
                                icon={Plus}
                                busy={busy}
                                disabled={cannotAdd}
                                title={!ssid.trim() ? 'Disabled until the name has content.' : undefined}
                            >
                                {busy ? 'Working…' : 'Add Network'}
                            </Button>
                            {!ssid.trim() && <span className="helper text-ink-muted">Disabled until the name has content.</span>}
                        </div>
                    </FieldRow>
                </form>
            </Panel>

            <p className="helper am-footnote">
                The list, add and remove are <span className="code">GET/POST /api/wifi</span> and{' '}
                <span className="code">DELETE /api/wifi/{'{ssid}'}</span>, rewriting <span className="code">wpa_supplicant.conf</span> and
                reconfiguring <span className="code">wlan0</span> each time. The Connection panel reads{' '}
                <span className="code">GET /api/network/link</span> (<span className="code">ip route</span> and{' '}
                <span className="code">wpa_cli</span> on the Pi), and each network's state the last scan,{' '}
                <span className="code">GET /api/network/scan</span>.
            </p>

            <ConfirmDialog
                open={pendingRemoval !== null}
                destructive
                title={`Forget ${pendingRemoval?.ssid ?? 'this network'}?`}
                description={
                    pendingRemoval && link?.ssid === pendingRemoval.ssid
                        ? 'The Pi is on this network now. The service rewrites wpa_supplicant.conf and reconfigures wlan0, and unless the Pi can hear another saved network, it and this dashboard stay offline until someone connects it again.'
                        : 'The service rewrites wpa_supplicant.conf and reconfigures wlan0, which drops the link for a second or two.'
                }
                confirmLabel="Forget Network"
                onConfirm={() => {
                    const target = pendingRemoval;
                    setPendingRemoval(null);
                    if (target) void onRemove(target.ssid);
                }}
                onCancel={() => setPendingRemoval(null)}
            />
        </div>
    );
}
