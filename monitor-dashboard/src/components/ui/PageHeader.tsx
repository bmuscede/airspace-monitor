import { Fragment } from 'react';
import type { ReactNode } from 'react';

interface PageHeaderProps {
    /** Where the page sits: "Settings / Backend". A section's own overview reads "Monitor". */
    breadcrumb?: readonly string[];
    title: string;
    description?: ReactNode;
    /** Actions on the right; on settings pages, the SaveBar. */
    children?: ReactNode;
}

/** Every view starts with this: breadcrumb, title, one sentence, actions on the right. */
export function PageHeader({ breadcrumb = [], title, description, children }: PageHeaderProps) {
    return (
        <header className="am-pagehead">
            <div className="am-pagehead__text">
                {breadcrumb.length > 0 && (
                    <p className="am-pagehead__crumbs eyebrow">
                        {breadcrumb.map((crumb, index) => (
                            <Fragment key={crumb}>
                                {index > 0 && <span aria-hidden="true">/</span>}
                                <span>{crumb}</span>
                            </Fragment>
                        ))}
                    </p>
                )}
                <h1 className="am-pagehead__title heading-1">{title}</h1>
                {description && <p className="am-pagehead__desc body">{description}</p>}
            </div>
            {children && <div className="am-pagehead__actions">{children}</div>}
        </header>
    );
}
