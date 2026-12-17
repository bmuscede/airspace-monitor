import { useCallback, useEffect, useState } from 'react';
import { hashToView, viewToHash } from './navigation';
import type { View } from './navigation';

/**
 * The current view, kept in the URL hash so the back button, a reload and a
 * bookmark all land on the same page. Hash routing needs no server support,
 * which matters when the Pi serves the dashboard from Vite or static files.
 */
export function useRoute(): [View, (view: View) => void] {
    const [view, setView] = useState<View>(() => hashToView(window.location.hash));

    useEffect(() => {
        const onHashChange = () => setView(hashToView(window.location.hash));
        window.addEventListener('hashchange', onHashChange);
        return () => window.removeEventListener('hashchange', onHashChange);
    }, []);

    const navigate = useCallback((next: View) => {
        const hash = viewToHash(next);
        if (window.location.hash !== hash) window.location.hash = hash;
        // Set directly as well: hashchange fires asynchronously, and the same
        // hash fires nothing at all.
        setView(next);
    }, []);

    return [view, navigate];
}
