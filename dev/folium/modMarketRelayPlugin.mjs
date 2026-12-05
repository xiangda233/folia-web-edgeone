import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createModMarketRelay } from '../../cloud-functions/_shared/modMarket.mjs';

// Development runs the same market relay as EdgeOne, so browser tests exercise the real download path.
export const modMarketRelayPlugin = () => ({
    name: 'folium-mod-market-relay',
    configureServer(server) {
        const relay = createModMarketRelay();
        server.middlewares.use(async (req, res, next) => {
            const url = new URL(req.url ?? '/', 'http://localhost');
            if (url.pathname !== '/api/mod-market') { next(); return; }
            const controller = new AbortController();
            const abort = () => controller.abort();
            const close = () => { if (!res.writableFinished) abort(); };
            req.once('aborted', abort);
            res.once('close', close);
            try {
                const response = await relay(new Request(url, { method: req.method ?? 'GET', signal: controller.signal }));
                res.statusCode = response.status;
                response.headers.forEach((value, name) => res.setHeader(name, value));
                if (response.body) await pipeline(Readable.fromWeb(response.body), res);
                else res.end();
            } catch (error) {
                console.warn('[WebMods] Development market relay failed', error);
                if (!res.headersSent) { res.statusCode = 502; res.end(); }
                else res.destroy();
            } finally {
                req.off('aborted', abort);
                res.off('close', close);
            }
        });
    },
});
