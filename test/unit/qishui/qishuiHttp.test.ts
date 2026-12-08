import { once } from 'node:events';
import { createServer } from 'node:http';
import { describe, expect, it, vi } from 'vitest';
import { createQishuiApi } from 'qishui-music-api';
import { createQishuiApp } from '../../../cloud-functions/api/qishui/[[default]].js';
import { ACCOUNT, QR, createQishuiSessionHandler } from '../../../cloud-functions/_shared/qishuiSession.mjs';

// Verify cookies on the HTTP wire, rather than only examining the session handler's cookie array.
const secret = '8'.repeat(64);
const env = { QISHUI_WEB_PREVIEW: 'true', QISHUI_SESSION_SECRET: secret };
const deviceId = '6'.repeat(19);
const withServer = async (app: ReturnType<typeof createQishuiApp>, run: (base: string) => Promise<void>) => {
    const server = createServer(app);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('Expected a TCP test server');
        await run(`http://127.0.0.1:${address.port}`);
    } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
};

describe('Qishui framework HTTP transport', () => {
    it('delivers every account fragment and QR deletion, restores the account, and clears every cookie on logout', async () => {
        const upstream = vi.fn(async (raw: RequestInfo | URL) => {
            const path = new URL(String(raw)).pathname;
            if (path === '/oauth/get_qrcode/') return Response.json({ data: { token: 'qr-token', qrcode: 'AA==' } });
            if (path === '/oauth/check_qrcode/') return Response.json({ data: { status: 'confirmed', code: 'auth-code' } });
            if (path.endsWith('/access/code/get/')) return Response.json({ data: { access_code: 'private-access', open_id: 'private-open', expires_time: 86400 } });
            if (path === '/passport/open/get_access_ticket/') return Response.json({}, { headers: {
                'bd-ticket-guard-server-data': Buffer.from(JSON.stringify({ ticket: 'private-ticket', ts_sign: 'private-sign', client_cert: 'C'.repeat(3200) })).toString('base64'),
            } });
            if (path.endsWith('/me/info/')) return Response.json({ data: { my_info: { id: 'opaque-account', nickname: 'Listener', is_vip: true } } });
            throw new Error('Unexpected Qishui fixture endpoint');
        });
        const run = createQishuiSessionHandler({ createApi: createQishuiApi, createDeviceId: () => deviceId, fetchImpl: upstream });
        await withServer(createQishuiApp({ env, run }), async base => {
            const jar = new Map<string, string>();
            const post = async (op: string, data = {}) => {
                const response = await fetch(`${base}/api/qishui/${op}`, { method: 'POST',
                    headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json',
                        Cookie: [...jar].map(([key, value]) => `${key}=${value}`).join('; ') }, body: JSON.stringify(data) });
                const cookies = response.headers.getSetCookie();
                for (const cookie of cookies) {
                    const pair = cookie.split(';')[0];
                    const index = pair.indexOf('=');
                    if (cookie.includes('Max-Age=0')) jar.delete(pair.slice(0, index));
                    else jar.set(pair.slice(0, index), pair.slice(index + 1));
                }
                expect(response.headers.get('cache-control')).toBe('no-store');
                return { response, cookies, body: await response.json() };
            };
            const start = await post('login_qr_key');
            expect(start.cookies).toHaveLength(1);
            expect(jar.has(QR)).toBe(true);
            const finish = await post('login_qr_check', { key: start.body.data.key });
            expect(finish.cookies).toHaveLength(4);
            expect(finish.body).toEqual({ ok: true, data: { state: 'confirmed' } });
            expect(jar.has(QR)).toBe(false);
            expect(jar.has(ACCOUNT)).toBe(true);
            expect(jar.has(ACCOUNT + '-1')).toBe(true);
            expect(JSON.stringify(finish.body)).not.toContain('private-');
            const status = await post('login_status');
            expect(status.body).toEqual({ ok: true, data: { id: 'opaque-account', nickname: 'Listener', isVip: true } });
            expect(status.cookies).toHaveLength(3);
            expect((await post('login_status')).body).toEqual(status.body);
            expect((await post('logout')).cookies).toHaveLength(4);
            expect(jar.size).toBe(0);
            expect((await post('login_status')).body).toEqual({ ok: true, data: null });
        });
    });

    it('preserves route validation and same-origin checks, including stripped framework mount paths', async () => {
        await withServer(createQishuiApp({ env }), async base => {
            const post = (path: string, body: string, site = 'same-origin') => fetch(base + path, { method: 'POST',
                headers: { Origin: base, 'Sec-Fetch-Site': site, 'Content-Type': 'application/json' }, body });
            expect((await post('/login_status', '{}')).status).toBe(200);
            expect((await post('/api/qishui/login_status', '{}', 'cross-site')).status).toBe(403);
            expect((await post('/api/qishui/like_song', '{}')).status).toBe(404);
            expect((await post('/api/qishui/login_qr_check', '{}')).status).toBe(400);
            const tooLarge = await post('/api/qishui/search', 'x'.repeat(4097));
            expect(tooLarge.status).toBe(413);
            expect(await tooLarge.json()).toEqual({ ok: false, error: { code: 'invalid-response', message: 'Request too large' } });
            expect((await post('/api/qishui/search', '{')).status).toBe(400);
        });
        await withServer(createQishuiApp({ env: {} }), async base => {
            expect((await fetch(base + '/api/qishui/login_status', { method: 'POST', body: '{}' })).status).toBe(404);
        });
    });
});
