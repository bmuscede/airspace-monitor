import { useEffect, useState } from 'react';

/**
 * The current time, refreshed every `intervalMs`. Rendering reads the clock
 * through this rather than calling Date.now() directly, so a render stays a
 * pure function of state and the page moves on with the clock.
 */
export function useNow(intervalMs = 60_000): number {
    const [now, setNow] = useState(() => Date.now());

    useEffect(() => {
        const timer = setInterval(() => setNow(Date.now()), intervalMs);
        return () => clearInterval(timer);
    }, [intervalMs]);

    return now;
}
