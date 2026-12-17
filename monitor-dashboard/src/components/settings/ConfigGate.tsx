import type { ReactNode } from 'react';
import { RefreshCw, Server } from 'lucide-react';
import { Button, Notice, PageHeader, Panel, SaveBar, StatusIndicator } from '../ui';

interface ConfigGateProps {
    loaded: boolean;
    loading: boolean;
    failed: boolean;
    onRetry: () => void;
    /** The page's own header, so it does not jump when the form arrives. */
    breadcrumb: readonly string[];
    title: string;
    description: string;
    /** Draw the page's SaveBar, disabled, where it will be. */
    withSaveBar?: boolean;
    children: ReactNode;
}

const noop = () => {};

/**
 * Holds the config-backed settings pages back until the service has answered
 * once.
 *
 * Rendering a form full of client-side defaults against a service that never
 * replied is the worst option here: it looks like the appliance's settings and
 * would be saved as if it were. Later reloads happen underneath the form, so a
 * refresh never pulls the page out from under someone typing.
 */
export default function ConfigGate({ loaded, loading, failed, onRetry, breadcrumb, title, description, withSaveBar = false, children }: ConfigGateProps) {
    if (loaded) return <>{children}</>;

    return (
        <div className="am-page">
            <PageHeader breadcrumb={breadcrumb} title={title} description={description}>
                {withSaveBar && (
                    <SaveBar
                        changeCount={0}
                        canSave={false}
                        blockedReason="Nothing can be saved until the settings are read."
                        onSave={noop}
                        onDiscard={noop}
                    />
                )}
            </PageHeader>
            <div className="max-w-[560px]">
                {failed ? (
                    <Panel title="Settings Could Not Be Read" icon={Server} meta="GET /api/config">
                        <div className="flex flex-col items-start gap-4">
                            <Notice tone="fault">
                                The dashboard could not fetch <span className="code">/api/config</span>. The monitor service may be
                                restarting, or this browser has lost the network. Nothing on this page can be edited until it answers.
                            </Notice>
                            <Button variant="primary" icon={RefreshCw} busy={loading} disabled={loading} onClick={onRetry}>
                                {loading ? 'Trying Again…' : 'Try Again'}
                            </Button>
                        </div>
                    </Panel>
                ) : (
                    <Panel title="Reading Settings" icon={Server} meta="GET /api/config">
                        <div className="flex flex-col gap-3">
                            <StatusIndicator state="caution">Waiting for the Service</StatusIndicator>
                            <p className="body text-ink-muted">
                                Reading the configuration from the monitor service. The form appears once it answers, so nothing
                                here is a guess.
                            </p>
                        </div>
                    </Panel>
                )}
            </div>
        </div>
    );
}
