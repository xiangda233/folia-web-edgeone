import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createQishuiApi } from 'qishui-music-api';
import { ACCOUNT, createQishuiSessionHandler, seal } from '../../../cloud-functions/_shared/qishuiSession.mjs';
import { track } from './fixtures';

// Preserve the SDK's separate media/client-token and account/ticket authentication paths.
const secret = '8'.repeat(64);
const deviceId = '6'.repeat(19);
const userId = 'fixture-account';
const songId = '6858453321292711949';
const mediaUrl = 'https://v3-dy-o.zjcdn.com/audio.m4a';
const accountRequest = (remaining = 7200000) => {
    const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const cookie = ACCOUNT + '=' + seal({ deviceId, exp: Date.now() + 60000, session: {
        deviceId, userId, user: { id: userId, nickname: 'Listener', isVip: false }, expiresAt: Date.now() + remaining,
        ticket: 'fixture-ticket', guardKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
        guardCert: 'fixture-cert', guardTsSign: 'fixture-sign', accessCode: 'fixture-access', openId: 'fixture-open',
    } }, secret, 'account');
    return new Request('https://local.example/api/qishui/audio', { headers: { Cookie: cookie } });
};
const handler = (fetchImpl: typeof fetch) => createQishuiSessionHandler({ createApi: createQishuiApi, createDeviceId: () => deviceId, fetchImpl });
const params = { id: songId, quality: 'standard' };

describe('Qishui web audio authentication', () => {
    it.each([7200000, 1000])('keeps media client authentication separate from the account, with expiry %i ms', async remaining => {
        const mediaRequests: Headers[] = [];
        const upstream = vi.fn(async (raw: RequestInfo | URL, options?: RequestInit) => {
            const url = new URL(String(raw));
            const headers = new Headers(options?.headers);
            if (url.pathname.endsWith('/client/token/get/')) return Response.json({ client_token: 'public-token' });
            if (url.pathname.endsWith('/access/code/refresh/')) return Response.json({ data: {
                access_code: 'renewed-access', open_id: 'fixture-open', expires_time: 86400,
            } });
            if (url.pathname === '/passport/open/get_access_ticket/') return Response.json({}, { headers: {
                'bd-ticket-guard-server-data': Buffer.from(JSON.stringify({ ticket: 'renewed-ticket', ts_sign: 'renewed-sign', client_cert: 'renewed-cert' })).toString('base64'),
            } });
            if (url.pathname.endsWith('/me/info/')) {
                expect(headers.get('access-token')).toBe('renewed-ticket');
                return Response.json({ data: { my_info: { id: userId, nickname: 'Listener' } } });
            }
            if (url.pathname.endsWith('/media/mget/')) {
                mediaRequests.push(headers);
                if (headers.get('access-token') !== 'public-token') return Response.json({ err_no: 28001003 });
                return Response.json({ data: { media_list: [{ media_id: songId, track_entity: {
                    ...track(songId), player_info: { full: { video_model_info: {
                        video_model: { video_list: [{ main_url: mediaUrl, video_meta: { quality: 'medium' } }] },
                    } } },
                } }] } });
            }
            throw new Error('Unexpected Qishui audio fixture endpoint');
        });
        const result = await handler(upstream)('audio', params, accountRequest(remaining), secret);
        expect(result.result).toMatchObject({ ok: true, data: { url: mediaUrl, quality: 'standard', preview: false } });
        expect(mediaRequests).toHaveLength(1);
        expect(mediaRequests[0].get('access-token')).toBe('public-token');
        expect(mediaRequests[0].has('bd-ticket-guard-client-data')).toBe(false);
        expect(JSON.stringify(result.result)).not.toMatch(/fixture-ticket|renewed-ticket|PRIVATE KEY/);
        if (remaining < 3600000) expect(result.cookies.some(value => value.startsWith(ACCOUNT + '='))).toBe(true);
    });

    it.each(['valid', 'revoked', 'network'] as const)('checks the account after media rejection: %s', async state => {
        const upstream = vi.fn(async (raw: RequestInfo | URL, options?: RequestInit) => {
            const url = new URL(String(raw));
            if (url.pathname.endsWith('/client/token/get/')) return Response.json({ client_token: 'public-token' });
            if (url.pathname.endsWith('/media/mget/')) return Response.json({ err_no: 28001003 });
            if (url.pathname.endsWith('/me/info/')) {
                expect(new Headers(options?.headers).get('access-token')).toBe('fixture-ticket');
                if (state === 'network') throw new Error('Synthetic network failure');
                if (state === 'revoked') return Response.json({ err_no: 28001003 });
                return Response.json({ data: { my_info: { id: userId, nickname: 'Listener' } } });
            }
            throw new Error('Unexpected Qishui audio fixture endpoint');
        });
        const result = await handler(upstream)('audio', params, accountRequest(), secret);
        expect(result.result).toMatchObject({ ok: false, error: {
            code: state === 'valid' ? 'unavailable' : state === 'revoked' ? 'auth-required' : 'network',
        } });
        if (state === 'valid') {
            expect(result.result.error).toMatchObject({ upstreamCode: '28001003',
                message: 'Qishui playback access was rejected, but the account session is valid' });
            expect(result.cookies.some(value => value.startsWith(ACCOUNT + '=') && !value.includes('Max-Age=0'))).toBe(true);
        } else if (state === 'revoked') {
            expect(result.cookies).toHaveLength(3);
            expect(result.cookies.every(cookie => cookie.includes('Max-Age=0'))).toBe(true);
        } else expect(result.cookies).toHaveLength(0);
    });

    it('preserves missing-player failures without declaring that a saved account is signed out', async () => {
        const upstream = vi.fn(async (raw: RequestInfo | URL) => new URL(String(raw)).pathname.endsWith('/client/token/get/')
            ? Response.json({ client_token: 'public-token' })
            : Response.json({ data: { media_list: [{ media_id: songId, track_entity: track(songId) }] } }));
        const result = await handler(upstream)('audio', params, accountRequest(), secret);
        expect(result.result).toMatchObject({ ok: false, error: { code: 'not-playable', message: 'Qishui returned no player information' } });
        expect(result.cookies).toHaveLength(0);
    });
});
