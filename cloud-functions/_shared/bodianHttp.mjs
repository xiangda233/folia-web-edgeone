import express from 'express';

// Preserve each session cookie on Node's HTTP response, matching the existing Qishui framework entry.
export function createBodianHttpApp(handler, env) {
    const app = express();
    app.disable('x-powered-by');
    app.use(express.raw({ type: () => true, limit: 6200 }));
    app.use(async (req, res, next) => {
        try {
            const url = new URL(req.originalUrl, `${req.protocol}://${req.get('host') ?? 'localhost'}`);
            if (/^\/[^/]+$/.test(url.pathname)) url.pathname = '/api/bodian' + url.pathname;
            const headers = new Headers();
            for (const [name, value] of Object.entries(req.headers)) {
                if (Array.isArray(value)) value.forEach(item => headers.append(name, item));
                else if (value !== undefined) headers.set(name, value);
            }
            const request = new Request(url, { method: req.method, headers,
                ...(!['GET', 'HEAD'].includes(req.method) && req.body?.length ? { body: req.body } : {}) });
            const response = await handler({ request, env });
            const body = Buffer.from(await response.arrayBuffer());
            for (const [name, value] of response.headers) {
                if (name.toLowerCase() !== 'set-cookie') res.setHeader(name, value);
            }
            const cookies = response.headers.getSetCookie();
            if (cookies.length) res.setHeader('Set-Cookie', cookies);
            res.status(response.status).end(body);
        } catch (error) { next(error); }
    });
    app.use((error, _req, res, _next) => {
        const tooLarge = error?.type === 'entity.too.large';
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.status(tooLarge ? 413 : 502).json({ ok: false, error: {
            code: tooLarge ? 'invalid-response' : 'network',
            message: tooLarge ? 'Request too large' : 'Bodian request failed',
        } });
    });
    return app;
}
