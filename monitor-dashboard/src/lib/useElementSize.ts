import { useEffect, useRef, useState } from 'react';

/**
 * An element's content size, kept current with a ResizeObserver. Whole pixels
 * only, so sub-pixel layout jitter does not re-render.
 */
export function useElementSize<T extends HTMLElement>() {
    const ref = useRef<T>(null);
    const [size, setSize] = useState({ width: 0, height: 0 });

    useEffect(() => {
        const element = ref.current;
        if (!element) return undefined;
        const observer = new ResizeObserver(([entry]) => {
            const width = Math.round(entry.contentRect.width);
            const height = Math.round(entry.contentRect.height);
            setSize(previous => (previous.width === width && previous.height === height ? previous : { width, height }));
        });
        observer.observe(element);
        return () => observer.disconnect();
    }, []);

    return [ref, size] as const;
}
