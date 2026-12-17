import { useEffect, useRef } from 'react';
import type { ReactNode } from 'react';
import { cx } from '../../lib/cx';
import { isBoolean, usePersistentState } from '../../lib/preferences';
import type { Theme } from '../../lib/preferences';
import { isFullHeight } from '../../lib/navigation';
import type { View } from '../../lib/navigation';
import { Sidebar } from './Sidebar';
import type { ShellStatus } from './Sidebar';
import { ThemeSwitch } from './ThemeSwitch';

interface AppShellProps {
    view: View;
    onNavigate: (view: View) => void;
    status: readonly ShellStatus[];
    theme: Theme;
    onThemeChange: (theme: Theme) => void;
    children: ReactNode;
}

/**
 * Sidebar on the left, the current page in the main area. The dashboard,
 * logs, logbook and timeline fill the window; everything else scrolls.
 */
export function AppShell({ view, onNavigate, status, theme, onThemeChange, children }: AppShellProps) {
    // The person decides whether the sidebar is a rail, and the choice persists.
    const [collapsed, setCollapsed] = usePersistentState('sidebarCollapsed', false, isBoolean);
    const mainRef = useRef<HTMLElement>(null);

    // A new page starts at its top.
    useEffect(() => {
        mainRef.current?.scrollTo({ top: 0 });
    }, [view]);

    return (
        <div className={cx('am-shell', isFullHeight(view) && 'ax-fill')}>
            <div className="ax-navwrap">
                <Sidebar
                    current={view}
                    onNavigate={onNavigate}
                    status={status}
                    collapsed={collapsed}
                    onCollapsedChange={setCollapsed}
                />
                <ThemeSwitch theme={theme} onChange={onThemeChange} />
            </div>
            <main ref={mainRef} className={cx('am-shell__main', view === 'dashboard' && 'ax-bleedmain')}>
                {children}
            </main>
        </div>
    );
}
