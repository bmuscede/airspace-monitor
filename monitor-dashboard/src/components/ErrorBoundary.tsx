import { Component } from 'react';
import type { ErrorInfo, ReactNode } from 'react';
import { OctagonAlert, RefreshCw } from 'lucide-react';
import { Button, Icon } from './ui';

interface ErrorBoundaryProps {
    children: ReactNode;
}

interface ErrorBoundaryState {
    error: Error | null;
}

/**
 * Catches render-time errors so a single bad payload cannot white-screen the
 * appliance. There is no devtools access on the Pi, so the fallback has to
 * explain itself and offer a way out.
 */
export default class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
    state: ErrorBoundaryState = { error: null };

    static getDerivedStateFromError(error: Error): ErrorBoundaryState {
        return { error };
    }

    componentDidCatch(error: Error, info: ErrorInfo) {
        console.error('Dashboard crashed:', error, info.componentStack);
    }

    handleReload = () => {
        window.location.reload();
    };

    render() {
        const { error } = this.state;
        if (!error) return this.props.children;

        return (
            <div className="flex min-h-screen items-center justify-center p-8">
                <div className="am-dialog max-w-[520px]" role="alert">
                    <div className="am-dialog__head">
                        <span className="am-tone-fault">
                            <Icon icon={OctagonAlert} size={20} />
                        </span>
                        <h1 className="am-dialog__title heading-3">The dashboard stopped responding</h1>
                    </div>
                    <div className="am-dialog__body body">
                        <p className="am-dialog__msg">
                            An unexpected error interrupted the interface. The monitor service keeps running on its
                            own — reloading the page brings the dashboard back.
                        </p>
                        <pre className="am-dialog__detail code">{error.stack ?? error.message ?? String(error)}</pre>
                    </div>
                    <div className="am-dialog__foot">
                        <span className="am-dialog__count helper">Nothing was lost: tracking and history carry on.</span>
                        <Button variant="primary" icon={RefreshCw} onClick={this.handleReload}>
                            Reload Dashboard
                        </Button>
                    </div>
                </div>
            </div>
        );
    }
}
