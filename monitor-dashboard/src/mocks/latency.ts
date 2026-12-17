/**
 * Resolves a dummy handler's answer after a short delay, the way a request
 * would, so loading states are exercised. Honours the AbortSignal exactly as
 * fetch() does, so callers need no special case for sample data.
 */
const SAMPLE_LATENCY_MS = 140;

export function respond<T>(produce: () => T, signal?: AbortSignal): Promise<T> {
    return new Promise((resolve, reject) => {
        const abort = () => {
            clearTimeout(timer);
            reject(new DOMException('The request was aborted.', 'AbortError'));
        };
        if (signal?.aborted) {
            abort();
            return;
        }
        const timer = setTimeout(() => {
            signal?.removeEventListener('abort', abort);
            try {
                resolve(produce());
            } catch (err) {
                reject(err);
            }
        }, SAMPLE_LATENCY_MS);
        signal?.addEventListener('abort', abort, { once: true });
    });
}
