import { describe, expect, it, vi } from 'vitest';
import { createQishuiApi } from 'qishui-music-api';
import { handleQishuiRequest as onRequest, qishuiParams } from '../../../cloud-functions/api/qishui/[[default]].js';
import { ACCOUNT, QR, createQishuiSessionHandler, open, seal } from '../../../cloud-functions/_shared/qishuiSession.mjs';

const secret = '8'.repeat(64);
const deviceId = '6'.repeat(19);
const now = Date.now();
const origin = 'https://local.example';
const request = (path: string, cookie = '') => new Request(origin + '/api/qishui/' + path, {
    method: 'POST', headers: { cookie, origin, 'sec-fetch-site': 'same-origin' }, body: '{}',
});
const cookieOf = (values: string[], name: string) => values.find(c => c.startsWith(name + '='))?.split(';')[0] ?? '';

describe('Qishui EdgeOne preview', () => {
    it.each([
        ['123', 12], ['opaque:account_A-123', 12], ['9'.repeat(40), 12], ['large-account', 3200],
    ] as const)('persists and renews SDK authorization for account %s with certificate size %i', async (userId, certificateSize) => {
        const user = { id: userId, nickname: 'Listener', is_vip: true };
        const upstream = vi.fn(async (raw: RequestInfo | URL) => {
            const path = new URL(String(raw)).pathname;
            if (path === '/oauth/get_qrcode/') return Response.json({ data: { token: 'qr-token', qrcode: 'AA==' } });
            if (path === '/oauth/check_qrcode/') return Response.json({ data: { status: 'confirmed', code: 'auth-code' } });
            if (path.endsWith('/access/code/get/')) return Response.json({ data: { access_code: 'private-access', open_id: 'private-open', expires_time: 86400 } });
            if (path === '/passport/open/get_access_ticket/') return Response.json({}, { headers: {
                'bd-ticket-guard-server-data': Buffer.from(JSON.stringify({ ticket: 'private-ticket', ts_sign: 'private-sign', client_cert: 'C'.repeat(certificateSize) })).toString('base64'),
            } });
            if (path.endsWith('/me/info/')) return Response.json({ data: { my_info: user } });
            throw new Error('Unexpected Qishui fixture endpoint');
        });
        const run = () => createQishuiSessionHandler({ createApi: createQishuiApi, createDeviceId: () => deviceId, fetchImpl: upstream });
        const make = await run()('login_qr_key', {}, request('login_qr_key'), secret);
        const finish = await run()('login_qr_check', { key: make.result.data.key }, request('login_qr_check', cookieOf(make.cookies, QR)), secret);
        expect(finish.result).toEqual({ ok: true, data: { state: 'confirmed' } });
        const account = finish.cookies.filter(c => c.startsWith(ACCOUNT) && !c.includes('Max-Age=0')).map(c => c.split(';')[0]).join('; ');
        expect(account).not.toBe('');
        expect(account).not.toContain('private-ticket');
        expect(JSON.stringify(finish.result)).not.toContain('private-');
        const status = await run()('login_status', {}, request('login_status', account), secret);
        expect(status.result).toEqual({ ok: true, data: { id: userId, nickname: 'Listener', isVip: true } });
        expect(cookieOf(status.cookies, ACCOUNT)).not.toBe('');
        expect(upstream.mock.calls.filter(([url]) => new URL(String(url)).pathname.endsWith('/me/info/'))).toHaveLength(2);
        const renewedAccount = status.cookies.filter(c => c.startsWith(ACCOUNT) && !c.includes('Max-Age=0')).map(c => c.split(';')[0]).join('; ');
        const restored = await run()('login_status', {}, request('login_status', renewedAccount), secret);
        expect(restored.result).toEqual(status.result);
        const logout = await run()('logout', {}, request('logout', renewedAccount), secret);
        expect(logout.cookies).toHaveLength(4);
        expect(logout.cookies.every(c => c.includes('Max-Age=0'))).toBe(true);
    });

    it.each(['', 'bad id', 'bad\naccount', 'a'.repeat(513)])('rejects a saved account ID outside the SDK contract (%j)', async userId => {
        const session = { deviceId, userId, user: { id: userId }, ticket: 'private-ticket', guardKey: 'private-key', expiresAt: now + 18000 };
        const account = ACCOUNT + '=' + seal({ session, deviceId, exp: now + 18000 }, secret, 'account');
        const createApi = vi.fn();
        const run = createQishuiSessionHandler({ createApi, createDeviceId: () => deviceId });
        expect((await run('login_status', {}, request('login_status', account), secret)).result).toEqual({ ok: true, data: null });
        expect(createApi).not.toHaveBeenCalled();
    });

    it.each([
        ['bad id', 10, 'Qishui authorized session has invalid account fields'],
        ['valid-account', 9000, 'Qishui authorized session exceeds the cookie storage limit'],
    ] as const)('distinguishes save failures for %s without emitting credentials or partial cookies', async (userId, size, message) => {
        const flow = QR + '=' + seal({ deviceId, token: 'private-qr', flowId: 'fixture-key', exp: now + 18000 }, secret, 'qr');
        const createApi = ({ sessions }: { sessions: { set(value: unknown): void } }) => ({
            request(op: string) {
                if (op === 'login_qr_key') return Promise.resolve({ ok: true, data: { key: 'sdk-key' } });
                sessions.set({ deviceId, userId, user: { id: userId }, expiresAt: now + 18000,
                    ticket: 'private-ticket', guardKey: 'private-key', guardCert: 'C'.repeat(size) });
                return Promise.resolve({ ok: true, data: { state: 'confirmed' } });
            },
        });
        const run = createQishuiSessionHandler({ createApi, createDeviceId: () => deviceId });
        const result = await run('login_qr_check', { key: 'fixture-key' }, request('login_qr_check', flow), secret);
        expect(result).toEqual({ result: { ok: false, error: { code: 'unavailable', message } }, cookies: [] });
        expect(JSON.stringify(result)).not.toContain('private-');
    });

    it('is opt-in and rejects operations outside the read-only vocabulary', async () => {
        expect((await onRequest({ request: request('search'), env: {} })).status).toBe(404);
        expect((await onRequest({ request: request('like_song'), env: { QISHUI_WEB_PREVIEW: 'true' } })).status).toBe(404);
        expect(qishuiParams('audio', { id: 'foo', quality: 'high' })).toBeNull();
        expect(qishuiParams('audio', { id: '7697305301625276451', quality: 'standard', decrypt: true })).toEqual({ id: '7697305301625276451', quality: 'standard' });
    });

    it('encrypts sessions and rejects expiry and cross-purpose substitution', () => {
        const token = seal({deviceId, exp: now + 1000, token: 'sensitive'}, secret, 'qr');
        expect(token).not.toContain('sensitive');
        expect(open(token, secret, 'qr', now)).toMatchObject({token: 'sensitive'});
        expect(open(token, secret, 'account', now)).toBeNull();
        expect(open(token + 'x', secret, 'qr', now)).toBeNull();
        expect(open(token, secret, 'qr', now + 1000)).toBeNull();
    });

    it('rehydrates the authorized QR only, isolates other browsers, and never returns an account credential', async () => {
        const QR_ENDPOINT = 'https://open.douyin.com/oauth/get_qrcode/';
        const png = 'data:image/png;base64,AA==';
        const upstream = vi.fn(async () => Response.json({data:{token:'upstream-qr-token',qrcode:'AA=='}}));
        const factory = ({sessions,fetch}: { sessions: {set(s: unknown): void}; fetch: typeof globalThis.fetch }) => {
            let token: string;
            return { async request(op: string) {
                if (op === 'login_qr_key') {
                    token = (await (await fetch(QR_ENDPOINT, { method: 'GET' })).json()).data.token;
                    return {ok:true,data:{key:'sdk-local-only'}};
                }
                if (op === 'login_qr_create') return {ok:true, data:{imageUrl:png}};
                if (op === 'login_qr_check') {
                    expect(token).toBe('upstream-qr-token');
                    sessions.set({deviceId,userId:'123',user:{id:'123',nickname:'User'},ticket:'private-ticket',guardKey:'private-key',expiresAt:now+18000});
                    return {ok:true, data:{state:'confirmed'}};
                }
                return {ok:true,data:null};
            } };
        };
        const run = () => createQishuiSessionHandler({ createApi: factory, createDeviceId: () => deviceId, fetchImpl: upstream });
        const make = await run()('login_qr_key',{},request('login_qr_key'),secret);
        expect(make.result.data).toMatchObject({imageUrl:png});
        const key = make.result.data.key;
        expect(make.result.data).not.toHaveProperty('token');
        const wrong = await run()('login_qr_check',{key},request('login_qr_check'),secret);
        expect(wrong.result.data).toEqual({state:'expired'});
        const finish = await run()('login_qr_check',{key},request('login_qr_check',cookieOf(make.cookies,QR)),secret);
        expect(finish.result.data).toEqual({state:'confirmed'});
        expect(upstream).toHaveBeenCalledOnce();
        const account = cookieOf(finish.cookies,ACCOUNT);
        expect(account).not.toContain('private-ticket');
        const status = await run()('login_status',{},request('login_status',account),secret);
        expect(status.result.data).toMatchObject({id:'123'});
        const logout = await run()('logout',{},request('logout',account),secret);
        expect(logout.cookies).toHaveLength(4);
        expect(logout.cookies.every(c=>c.includes('Max-Age=0'))).toBe(true);
    });
});
