import { createReadStream, existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Plugin } from 'vite';

/**
 * Dummy handler for the airline logo endpoint the dashboard expects
 * (GET /api/airlines/{icao}/logo), answered by the Vite server from the
 * repository's data/logos/{icao}.png until the monitor service serves it.
 *
 * It runs ahead of the /api proxy, so only this one path is intercepted;
 * every other /api call still reaches the service. Delete this plugin (and its
 * line in vite.config.ts) once the service implements the endpoint.
 */
const LOGO_PATH = /^\/api\/airlines\/([A-Za-z0-9]{2,4})\/logo\/?(?:\?.*)?$/;

export function mockAirlineLogos(logoDir: string): Plugin {
    const directory = resolve(logoDir);
    return {
        name: 'airspace-mock-airline-logos',
        configureServer(server) {
            server.middlewares.use((req, res, next) => {
                const match = req.method === 'GET' && req.url ? LOGO_PATH.exec(req.url) : null;
                if (!match) return next();

                const file = resolve(directory, `${match[1].toUpperCase()}.png`);
                if (!file.startsWith(directory) || !existsSync(file)) {
                    res.statusCode = 404;
                    res.end();
                    return;
                }
                res.setHeader('Content-Type', 'image/png');
                res.setHeader('Cache-Control', 'public, max-age=86400');
                createReadStream(file).pipe(res);
            });
        },
    };
}
