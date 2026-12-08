import type { createBodianApi } from 'bodian-music-api';
import { describe, expect, it, vi } from 'vitest';
import { createBodianReadHandler } from '../../../cloud-functions/api/bodian/[[default]].js';
import { bodianAudioRoute, serveBodianAudio } from '../../../cloud-functions/_shared/bodianAudio.mjs';
import { bodianCoverUrl, rewriteBodianCovers, serveBodianCover } from '../../../cloud-functions/_shared/bodianCover.mjs';
import { ACCOUNT_COOKIE, FLOW_COOKIE, openBodian, sealBodian } from '../../../cloud-functions/_shared/bodianSession.mjs';

const env = { BODIAN_WEB_PREVIEW: 'true', BODIAN_SESSION_SECRET: 'a'.repeat(64) };
const base = 'https://example.test';
const secret = env.BODIAN_SESSION_SECRET;
const deviceId = '1'.repeat(32);
const body = (operation: string, data: object = {}, cookie = '', origin = base) => new Request(base + '/api/bodian/' + operation, {
    method: 'POST',
    headers: { Origin: origin, 'Sec-Fetch-Site': origin === base ? 'same-origin' : 'cross-site', Cookie: cookie },
    body: JSON.stringify(data),
});
const header = (headers: Headers, name: string) => headers.getSetCookie().find(c => c.startsWith(name + '='))?.split(';')[0] ?? '';
const api = { request: vi.fn(async () => ({ ok: true, data: null })) };

describe('Bodian EdgeOne experimental integration', () => {
    it('stays unavailable by default and rejects crossorigin, writes, and invalid IDs', async () => {
        const handle = createBodianReadHandler(async () => api);
        expect((await handle({ request: body('search'), env: {} })).status).toBe(404);
        expect((await handle({ request: body('search', { query: 'x' }, '', 'https://other.test'), env })).status).toBe(403);
        expect((await handle({ request: body('like_song'), env })).status).toBe(404);
        expect((await handle({ request: body('audio', { id: '../1' }), env })).status).toBe(400);
    });

    it('forwards allowed input only, and preserves the preview marker', async () => {
        const request = vi.fn(async () => ({ ok: true, data: { url: 'https://ga-sycdn.kuwo.cn/song',
            quality: 'standard', fetchedAt: 123, preview: { startTime: 0, endTime: 30 }, token: 'must-not-leak' } }));
        const handle = createBodianReadHandler(async () => ({ request }));
        const r = await handle({ request: body('audio', { id: '123', token: 'client', uid: '2', headers: 'client' }), env });
        expect(request).toHaveBeenCalledWith('audio', { id: '123', quality: 'standard', freeSign: '' });
        const j = await r.json();
        expect(j.data.preview).toEqual({ startTime: 0, endTime: 30 });
        expect(j.data).not.toHaveProperty('token');
        expect(j.data.url).toMatch(/^\/api\/bodian-media\?k=/);
    });

    it('uses authenticated encryption with distinct cookie types and expires state', () => {
        const capsule = sealBodian({ deviceId, exp: 10_000, hidden: 'sensitive' }, secret, 'qr');
        expect(capsule).not.toContain('sensitive');
        expect(openBodian(capsule, secret, 'qr', 100)).toMatchObject({ hidden: 'sensitive' });
        expect(openBodian(capsule, secret, 'qr', 10_000)).toBeNull();
        expect(openBodian(capsule, secret, 'account', 100)).toBeNull();
        expect(openBodian(capsule, 'b'.repeat(64), 'qr', 100)).toBeNull();
    });

    it('relays only a sealed trusted URL and a capped single byte range', async () => {
        expect(bodianAudioRoute('https://ga-sycdn.kuwo.cn.evil.test/file', secret)).toBeNull();
        const route = bodianAudioRoute('https://ga-sycdn.kuwo.cn/file', secret) ?? '';
        const token = new URL(base + route).searchParams.get('k') ?? '';
        const media = new Request(base + route, { headers: { Range: 'bytes=0-' } });
        const fetcher = vi.fn(async () => new Response('mp3', { status: 206, headers: {
            'Content-Range': 'bytes 0-2/3', 'Content-Length': '3', 'Content-Type': 'audio/mpeg',
        } }));
        expect(await (await serveBodianAudio(media, token, secret, fetcher)).text()).toBe('mp3');
        expect(fetcher).toHaveBeenCalledWith(new URL('https://ga-sycdn.kuwo.cn/file'), expect.objectContaining({
            redirect: 'manual', headers: { Range: 'bytes=0-1048575', 'Accept-Encoding': 'identity' },
        }));
        expect((await serveBodianAudio(media, token + 'x', secret, fetcher)).status).toBe(404);
        expect(fetcher).toHaveBeenCalledOnce();
    });

    it('uses verified full-track CDN hosts and accepts a bounded chunked 206', async () => {
        for (const host of ['bd-lv.kuwo.cn', 'bd-er.kuwo.cn']) {
            const route = bodianAudioRoute('https://' + host + '/track', secret)!;
            const token = new URL(base + route).searchParams.get('k');
            const fetcher = vi.fn(async () => new Response('abc', { status: 206,
                headers: { 'Content-Range': 'bytes 1-3/4', 'Content-Type': 'audio/mpeg' } }));
            const r = await serveBodianAudio(new Request(base, { headers: { Range: 'bytes=1-3' } }), token, secret, fetcher);
            expect(r.status).toBe(206);
            expect(r.headers.get('Content-Length')).toBe('3');
            expect(await r.text()).toBe('abc');
            const oversized = vi.fn(async () => new Response('abcd', { status: 206,
                headers: { 'Content-Range': 'bytes 1-3/4', 'Content-Type': 'audio/mpeg' } }));
            expect((await serveBodianAudio(new Request(base, { headers: { Range: 'bytes=1-3' } }), token, secret, oversized)).status).toBe(502);
        }
    });

    it('reports relay failure stages without exposing signed URLs from exceptions', async () => {
        const original = 'https://img4.kuwo.cn/star/albumcover/800/example.webp';
        const cover = rewriteBodianCovers({ albumPic: original }, secret).albumPic;
        const token = new URL(base + cover).searchParams.get('k');
        const fetcher = vi.fn(async () => { throw new TypeError('private-signed-url', {
            cause: { code: 'ERR_INVALID_ARG_TYPE', message: 'private-signed-url' },
        }); });
        const response = await serveBodianCover(token, secret, fetcher);
        expect(response.status).toBe(502);
        expect(response.headers.get('X-Folia-Bodian-Error')).toBe('cover-fetch-or-read');
        expect(response.headers.get('X-Folia-Bodian-Error-Code')).toBe('ERR_INVALID_ARG_TYPE');
        expect(JSON.stringify([...response.headers])).not.toContain('private-signed-url');
        expect(await response.text()).toBe('');
    });

    it('signs known Kuwo image paths, validates MIME, and rejects modified cover links', async () => {
        const original = 'http://img3.sycdn.kuwo.cn/star/albumcover/700/example.jpg';
        const rewritten = rewriteBodianCovers({ resultList: [{ albumPic: original }] }, secret);
        const route = rewritten.resultList[0].albumPic;
        expect(rewriteBodianCovers({ albumPic: original }, secret).albumPic).toBe(route);
        expect(route).toMatch(/^\/api\/bodian\/cover\?k=/);
        const token = new URL(base + route).searchParams.get('k')!;
        const fetcher = vi.fn(async () => new Response('jpeg', { headers: { 'Content-Type': 'image/jpeg' } }));
        expect(await (await serveBodianCover(token, secret, fetcher)).text()).toBe('jpeg');
        expect(fetcher).toHaveBeenCalledWith(new URL('https://img3.kuwo.cn/star/albumcover/700/example.jpg'), expect.objectContaining({ redirect: 'manual' }));
        expect((await serveBodianCover('A' + token, secret, fetcher)).status).toBe(404);
        expect((await serveBodianCover(token, secret, async () => new Response('<svg/>', { headers: { 'Content-Type': 'image/svg+xml' } }))).status).toBe(502);
        expect(bodianCoverUrl('https://img3.kuwo.cn.evil.test/star/albumcover/700/example.jpg')).toBeNull();
        expect(bodianCoverUrl('https://img3.kuwo.cn/star/albumcover/700/example.jpg?credentials=bad')).toBeNull();
    });

    it('relays the observed playlist picture paths instead of exposing their broken TLS hostname', () => {
        const path = '/star/userpl2015/57/9/1774003355082_604707057_300.jpg';
        const original = 'http://img1.kwcdn.kuwo.cn' + path;
        expect(bodianCoverUrl(original)?.href).toBe('https://img1.kuwo.cn' + path);
        expect(rewriteBodianCovers({ pic: original }, secret).pic).toMatch(/^\/api\/bodian\/cover\?k=/);
        for (const suffix of ['?token=private', '#fragment', '/../other.jpg']) {
            expect(bodianCoverUrl(original + suffix)).toBeNull();
        }
        expect(bodianCoverUrl(original.replace('/57/9/', '/unknown/9/'))).toBeNull();
        expect(bodianCoverUrl(original.replace('img1.kwcdn.kuwo.cn', 'img1.kwcdn.kuwo.cn.evil.test'))).toBeNull();
    });

    it('routes library reads through the current sealed account only, and never takes a client user id', async () => {
        const session = { uid: '123', token: 'secret', user: { id: '123', nickname: 'Example' } };
        const account = ACCOUNT_COOKIE + '=' + sealBodian({ deviceId, exp: Date.now() + 10_000, session }, secret, 'account');
        const request = vi.fn(async () => ({ ok: true, data: [] }));
        const factory = vi.fn(() => ({ request }));
        const handle = createBodianReadHandler(async () => api, async () => factory as unknown as typeof createBodianApi);
        expect((await handle({ request: body('user_playlists'), env })).status).toBe(401);
        expect((await handle({ request: body('playlist_tracks', { id: '3', source: 5 }), env })).status).toBe(401);
        expect(request).not.toHaveBeenCalled();
        expect((await handle({ request: body('user_playlists', { userId: '999', offset: 10, limit: 5 }, account), env })).status).toBe(200);
        expect(request).toHaveBeenCalledWith('user_playlists', { limit: 5, offset: 10 });
        expect((await handle({ request: body('playlist_tracks', { id: '789', source: 5, limit: 6, offset: 4 }, account), env })).status).toBe(200);
        expect(request).toHaveBeenCalledWith('playlist_tracks', { id: '789', source: 5, limit: 6, offset: 4 });
    });

    it('carries QR state and the session across separate handlers without exposing the token', async () => {
        type Inject = { sessions?: { set(session: unknown): void } };
        const factory = ({ sessions }: Inject) => ({
            async request(operation: string) {
                if (operation === 'login_qr_key') return { ok: true, data: { key: 'upstream-private-qr-key' } };
                if (operation === 'login_qr_check') {
                    sessions?.set({ uid: '123', token: 'secret-upstream-token', user: { id: '123', nickname: 'Example' } });
                    return { ok: true, data: { state: 'confirmed' } };
                }
                return { ok: true, data: null };
            },
        });
        const handle = () => createBodianReadHandler(async () => api, async () => factory as unknown as typeof createBodianApi);
        const start = await handle()({ request: body('login_qr_key'), env });
        const { data: { key } } = await start.json();
        expect(key).not.toContain('upstream');
        const pending = header(start.headers, FLOW_COOKIE);
        expect(start.headers.get('set-cookie')).toMatch(/Secure; HttpOnly; SameSite=Strict/);
        const wrongBrowser = await handle()({ request: body('login_qr_check', { key }), env });
        expect(await wrongBrowser.json()).toEqual({ ok: true, data: { state: 'expired' } });
        const finish = await handle()({ request: body('login_qr_check', { key }, pending), env });
        expect(await finish.text()).not.toContain('secret-upstream-token');
        const account = header(finish.headers, ACCOUNT_COOKIE);
        expect(account).toContain(ACCOUNT_COOKIE + '=');
        expect(account).not.toContain('secret-upstream-token');
        const status = await handle()({ request: body('login_status', {}, account), env });
        expect(await status.json()).toMatchObject({ ok: true, data: { id: '123' } });
        const logout = await handle()({ request: body('logout', {}, account), env });
        expect(logout.headers.getSetCookie()).toHaveLength(2);
        expect(logout.headers.getSetCookie().every(c => /Max-Age=0/.test(c))).toBe(true);
    });
});
