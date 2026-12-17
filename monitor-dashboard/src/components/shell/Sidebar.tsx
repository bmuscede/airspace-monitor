import { useState } from 'react';
import { ChevronDown, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import { Icon, StatusShape, STATE_TONE } from '../ui';
import type { StatusState } from '../ui';
import { cx } from '../../lib/cx';
import { NAV_GROUPS, sectionOf } from '../../lib/navigation';
import type { NavSection, SectionId, View } from '../../lib/navigation';
import { Wordmark } from './Wordmark';

export interface ShellStatus {
    label: string;
    state: StatusState;
    text: string;
}

interface SidebarProps {
    current: View;
    onNavigate: (view: View) => void;
    /** Service and receiver health, at the top of the full sidebar on every page. */
    status: readonly ShellStatus[];
    collapsed: boolean;
    onCollapsedChange: (collapsed: boolean) => void;
}

/**
 * A chevron toggle, remembered only while you stay in the section it was made
 * in. Moving to another section drops it, so the section you are in always
 * opens by itself and the others fold away.
 */
interface OpenOverride {
    open: boolean;
    madeIn: SectionId;
}

/**
 * Every section is a page with its own pages listed beneath it. Clicking a
 * section opens its overview; its chevron only opens or closes the list. On the
 * rail, a section's pages open in a menu beside its icon (CSS, on hover and focus).
 */
export function Sidebar({ current, onNavigate, status, collapsed, onCollapsedChange }: SidebarProps) {
    const currentSection = sectionOf(current);
    const [overrides, setOverrides] = useState<Partial<Record<SectionId, OpenOverride>>>({});

    const isOpen = (id: SectionId) => {
        const override = overrides[id];
        if (override && override.madeIn === currentSection) return override.open;
        return id === currentSection;
    };

    const toggle = (id: SectionId) =>
        setOverrides(previous => ({ ...previous, [id]: { open: !isOpen(id), madeIn: currentSection } }));

    const renderSection = (section: NavSection) => {
        const open = isOpen(section.id);
        const onOverview = current === section.view;
        const inSection = currentSection === section.id && !onOverview;
        const hasPages = section.pages.length > 0;

        const item = (
            <button
                type="button"
                className="am-nav__item label"
                aria-current={onOverview ? 'page' : undefined}
                title={collapsed && !hasPages ? section.label : undefined}
                onClick={() => onNavigate(section.view)}
            >
                <Icon icon={section.icon} size={20} className="am-nav__icon" />
                <span className="am-nav__text">{section.label}</span>
            </button>
        );

        return (
            <li
                key={section.id}
                className="ax-nav__sec"
                data-open={hasPages && open ? 'true' : 'false'}
                data-section={inSection ? 'true' : 'false'}
            >
                {hasPages ? (
                    <div className="ax-nav__row">
                        {item}
                        <button
                            type="button"
                            className="ax-nav__chev"
                            aria-expanded={open}
                            aria-controls={`nav-${section.id}-pages`}
                            aria-label={`${open ? 'Hide' : 'Show'} the ${section.label} pages`}
                            title={open ? 'Hide its pages' : 'Show its pages'}
                            onClick={() => toggle(section.id)}
                        >
                            <Icon icon={ChevronDown} />
                        </button>
                    </div>
                ) : (
                    item
                )}

                {hasPages && (
                    <div className="ax-nav__sub" id={`nav-${section.id}-pages`}>
                        <ul className="ax-nav__subs">
                            {section.pages.map(page => (
                                <li key={page.view}>
                                    <button
                                        type="button"
                                        className="ax-nav__child label"
                                        aria-current={current === page.view ? 'page' : undefined}
                                        tabIndex={open ? undefined : -1}
                                        onClick={() => onNavigate(page.view)}
                                    >
                                        <span className="am-nav__text">{page.label}</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                {collapsed && (
                    <div className="ax-nav__fly">
                        <button
                            type="button"
                            className="ax-nav__child ax-nav__flyhead label"
                            aria-current={onOverview ? 'page' : undefined}
                            onClick={() => onNavigate(section.view)}
                        >
                            {section.label}
                        </button>
                        {section.pages.map(page => (
                            <button
                                key={page.view}
                                type="button"
                                className="ax-nav__child label"
                                aria-current={current === page.view ? 'page' : undefined}
                                onClick={() => onNavigate(page.view)}
                            >
                                {page.label}
                            </button>
                        ))}
                    </div>
                )}
            </li>
        );
    };

    return (
        <aside className={cx('am-nav', collapsed && 'am-nav--collapsed')} aria-label="Main">
            <div className="am-nav__brand">
                <Wordmark />
            </div>

            <div className="am-nav__status" role="status" aria-live="polite">
                {status.map(row => (
                    <div key={row.label} className="am-nav__status-row">
                        <span className="am-nav__status-name helper">{row.label}</span>
                        <span className={cx('am-nav__status-value', STATE_TONE[row.state])}>
                            <StatusShape state={row.state} />
                            <span className="am-nav__text eyebrow">{row.text}</span>
                        </span>
                    </div>
                ))}
            </div>

            <nav className="am-nav__groups">
                {NAV_GROUPS.map((group, index) => (
                    <div key={index} className="am-nav__group">
                        {index > 0 && <p className="ax-nav__rule" aria-hidden="true" />}
                        <ul className="am-nav__list">{group.map(renderSection)}</ul>
                    </div>
                ))}
            </nav>

            <div className="am-nav__foot">
                <button
                    type="button"
                    className="am-nav__item label"
                    aria-expanded={!collapsed}
                    title={collapsed ? 'Expand the sidebar' : 'Collapse the sidebar'}
                    onClick={() => onCollapsedChange(!collapsed)}
                >
                    <Icon icon={collapsed ? PanelLeftOpen : PanelLeftClose} size={20} className="am-nav__icon" />
                    <span className="am-nav__text">Collapse</span>
                </button>
            </div>
        </aside>
    );
}
