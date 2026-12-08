import { once } from 'node:events';
import { createServer } from 'node:http';
import type { createBodianApi } from 'bodian-music-api';
import { describe, expect, it } from 'vitest';
import { createBodianApp, createBodianReadHandler } from '../../../cloud-functions/api/bodian/[[default]].js';
import { ACCOUNT_COOKIE, FLOW_COOKIE } from '../../../cloud-functions/_shared/bodianSession.mjs';

// Check the framework's real HTTP headers for complete sign-in and sign-out cookie delivery.
const env = { BODIAN_WEB_PREVIEW: 'true', BODIAN_SESSION_SECRET: '9'.repeat(64) };
type Reply = { ok: boolean; data: { key?: string; state?: string; id?: string } | null };
const withServer = async (app: ReturnType<typeof createBodianApp>, run: (base: string) => Promise<void>) => {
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

describe('Bodian framework HTTP transport', () => {
    it('sends separate QR and account cookies, restores the account and clears both cookies on logout', async () => {
        const factory = ({ sessions }: { sessions?: { set(value: unknown): void } }) => ({
            async request(operation: string) {
                if (operation === 'login_qr_key') return { ok: true, data: { key: 'fixture-upstream-qr' } };
                if (operation === 'login_qr_check') {
                    sessions?.set({ uid: '123', token: 'fixture-account-token', user: { id: '123', nickname: 'Listener' } });
                    return { ok: true, data: { state: 'confirmed' } };
                }
                return { ok: true, data: null };
            },
        });
        const handler = createBodianReadHandler(async () => factory({}), async () => factory as unknown as typeof createBodianApi);
        await withServer(createBodianApp({ env, handler }), async base => {
            const jar = new Map<string, string>();
            const post = async (operation: string, params = {}) => {
                const response = await fetch(`${base}/api/bodian/${operation}`, { method: 'POST',
                    headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', 'Content-Type': 'application/json',
                        Cookie: [...jar].map(([key, value]) => `${key}=${value}`).join('; ') }, body: JSON.stringify(params) });
                const cookies = response.headers.getSetCookie();
                for (const cookie of cookies) {
                    const pair = cookie.split(';')[0];
                    const split = pair.indexOf('=');
                    if (cookie.includes('Max-Age=0')) jar.delete(pair.slice(0, split));
                    else jar.set(pair.slice(0, split), pair.slice(split + 1));
                }
                expect(response.headers.get('cache-control')).toBe('no-store');
                return { cookies, body: await response.json() as Reply };
            };
            const start = await post('login_qr_key');
            expect(start.cookies).toHaveLength(1);
            expect(jar.has(FLOW_COOKIE)).toBe(true);
            const finish = await post('login_qr_check', { key: start.body.data?.key });
            expect(finish.cookies).toHaveLength(2);
            expect(finish.body.data?.state).toBe('confirmed');
            expect(jar.has(FLOW_COOKIE)).toBe(false);
            expect(jar.has(ACCOUNT_COOKIE)).toBe(true);
            expect(JSON.stringify(finish.body)).not.toContain('fixture-account-token');
            expect((await post('login_status')).body.data?.id).toBe('123');
            const logout = await post('logout');
            expect(logout.cookies).toHaveLength(2);
            expect(logout.cookies.every(cookie => cookie.includes('Max-Age=0'))).toBe(true);
            expect(jar.size).toBe(0);
            expect((await post('login_status')).body).toEqual({ ok: true, data: null });
        });
    });

    it('retains validation, disabled defaults, mount paths and binary responses', async () => {
        await withServer(createBodianApp({ env }), async base => {
            const post = (path: string, body = '{}', site = 'same-origin') => fetch(base + path, { method: 'POST',
                headers: { Origin: base, 'Sec-Fetch-Site': site, 'Content-Type': 'application/json' }, body });
            expect((await post('/login_status')).status).toBe(200);
            expect((await post('/api/bodian/login_status', '{}', 'cross-site')).status).toBe(403);
            expect((await post('/api/bodian/like_song')).status).toBe(404);
            expect((await post('/api/bodian/login_qr_check')).status).toBe(400);
            expect((await post('/api/bodian/search', '{')).status).toBe(400);
            expect((await post('/api/bodian/search', 'x'.repeat(6201))).status).toBe(413);
        });
        await withServer(createBodianApp({ env: {} }), async base => {
            expect((await fetch(base + '/api/bodian/login_status', { method: 'POST', body: '{}' })).status).toBe(404);
        });
        await withServer(createBodianApp({ handler: async () => new Response(new Uint8Array([0, 255, 1]), {
            headers: { 'Content-Type': 'image/png' },
        }) }), async base => {
            const response = await fetch(base + '/cover');
            expect(response.headers.get('content-type')).toBe('image/png');
            expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([0, 255, 1]);
        });
    });
});
