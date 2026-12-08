import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { isAccountId } from 'qishui-music-api';
import { MAX_ACCOUNT_TOKEN, accountCookiesFor, clearAccountCookies, readAccountToken,
    qishuiCookie as cookie, qishuiCookieValue as cookieValue } from './qishuiAccountCookies.mjs';

// Store only authorized sessions; QR credentials are carried between invocations in an expiring HttpOnly capsule.
export const QR = '__Host-folia-qishui-qr';
export { ACCOUNT } from './qishuiAccountCookies.mjs';
const TTL = 300_000;
const MAX_AGE = 604_800_000;
export const usableSecret = s => typeof s === 'string' && /^[0-9a-f]{64}$/i.test(s);
const derive = s => createHash('sha256').update('folia-qishui-v1:').update(s).digest();
const qrEndpoint = u => u.origin === 'https://open.douyin.com' && u.pathname === '/oauth/get_qrcode/';
const validDevice = s => typeof s === 'string' && /^\d{19}$/.test(s);
const success = data => ({ ok: true, data });
const unavailable = message => ({ ok: false, error: { code: 'unavailable', message } });

export const seal = (data, secret, kind) => {
    const iv = randomBytes(12), cipher = createCipheriv('aes-256-gcm', derive(secret), iv);
    cipher.setAAD(Buffer.from(kind));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(data)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
};
export const open = (token, secret, kind, now) => {
    if (!usableSecret(secret) || typeof token !== 'string' || token.length > (kind === 'account' ? MAX_ACCOUNT_TOKEN : 3650) || !/^[\w-]+$/.test(token)) return null;
    try {
        const bytes = Buffer.from(token,'base64url');
        if (bytes.length < 29 || bytes.toString('base64url') !== token) return null;
        const cipher = createDecipheriv('aes-256-gcm', derive(secret), bytes.subarray(0,12));
        cipher.setAAD(Buffer.from(kind)); cipher.setAuthTag(bytes.subarray(12,28));
        const p = JSON.parse(Buffer.concat([cipher.update(bytes.subarray(28)),cipher.final()]).toString('utf8'));
        return validDevice(p.deviceId) && Number.isFinite(p.exp) && p.exp > now ? p : null;
    } catch { return null; }
};
export function qishuiStore(deviceId, saved = null) {
    let value = saved, revision = 0;
    return { deviceId, get revision() { return revision; }, get: () => value,
        set(v) { value = v; revision++; }, clear() { value = null; revision++; } };
}
// Account IDs follow the SDK's opaque-string contract, independently of numeric track IDs.
const validSession = (s, deviceId) => s && s.deviceId === deviceId && isAccountId(s.userId)
    && typeof s.ticket === 'string' && s.ticket && typeof s.guardKey === 'string' && s.guardKey
    && Number.isFinite(s.expiresAt) && s.user?.id === s.userId;
const userOf = s => ({ id: s.userId, nickname: String(s.user?.nickname ?? '').slice(0,120), isVip: s.user?.isVip === true });

export function createQishuiSessionHandler({ createApi, createDeviceId, fetchImpl = fetch, now = Date.now }) {
    const create = (sessions, fetcher = fetchImpl) => createApi({ deviceId: sessions.deviceId, sessions,
        fetch: (url, options) => fetcher(url, { ...options, credentials: 'omit' }), log: () => {}, warn: () => {} });
    return async (op, params, req, secret) => {
        const cookies = [], done = result => ({ result, cookies });
        if (!usableSecret(secret)) return done(unavailable('Qishui preview needs QISHUI_SESSION_SECRET (64 hexadecimal characters)'));
        const account = open(readAccountToken(req),secret,'account', now());
        const saved = validSession(account?.session, account?.deviceId) ? account.session : null;
        const flow = open(cookieValue(req, QR),secret,'qr', now());
        const currentDevice = saved?.deviceId ?? createDeviceId();
        const save = (session, deviceId) => {
            if (!validSession(session, deviceId)) return unavailable('Qishui authorized session has invalid account fields');
            const value = seal({ session, deviceId, exp: now() + MAX_AGE }, secret, 'account');
            const parts = accountCookiesFor(value, MAX_AGE / 1000);
            if (!parts) return unavailable('Qishui authorized session exceeds the cookie storage limit');
            cookies.push(...parts);
            return null;
        };
        if (op === 'logout') { cookies.push(cookie(QR), ...clearAccountCookies()); return done(success(null)); }
        if (op === 'login_qr_key') {
            let token;
            const api = create(qishuiStore(currentDevice), async (url, options) => {
                const response = await fetchImpl(url, options);
                if (response.ok && qrEndpoint(new URL(url))) token = (await response.clone().json())?.data?.token;
                return response;
            });
            const start = await api.request(op, {});
            if (!start.ok) return done(start);
            const image = await api.request('login_qr_create', { key: start.data.key });
            if (typeof token !== 'string' || !token || token.length > 1500 || !image.ok
                || !/^data:image\/png;base64,[a-z0-9+/=]+$/i.test(image.data.imageUrl) || image.data.imageUrl.length > 250000) {
                return done(unavailable('Invalid Qishui QR response'));
            }
            const flowId = randomUUID();
            cookies.push(cookie(QR,seal({ token, flowId, deviceId:currentDevice, exp:now()+TTL },secret,'qr'),TTL/1000));
            return done(success({ key: flowId, imageUrl: image.data.imageUrl }));
        }
        if (op === 'login_qr_check' || op === 'login_qr_cancel') {
            if (!flow || flow.flowId !== params.key || typeof flow.token !== 'string' || !flow.token) return done(success({state:'expired'}));
            if (op === 'login_qr_cancel') { cookies.push(cookie(QR)); return done(success(null)); }
            const sessions = qishuiStore(flow.deviceId);
            let seed = true;
            // Restore the SDK's pending-token record only: upstream polling, consent, and token exchange stay real.
            const api = create(sessions, (url, options) => {
                if (seed && qrEndpoint(new URL(url)) && options?.method === 'GET') {
                    seed = false;
                    return Promise.resolve(Response.json({ data: { token: flow.token, qrcode: 'AA==' } }));
                }
                return fetchImpl(url, options);
            });
            const restored = await api.request('login_qr_key', {});
            if (!restored.ok) return done(restored);
            const result = await api.request(op, {key:restored.data.key});
            if (result.ok && result.data?.state === 'confirmed') {
                const failure = save(sessions.get(), flow.deviceId);
                if (failure) return done(failure);
                cookies.push(cookie(QR));
                return done(success({ state:'confirmed' }));
            }
            if (result.ok && ['expired','error'].includes(result.data?.state)) cookies.push(cookie(QR));
            return done(result);
        }
        if (op === 'login_status' && !saved) return done(success(null));
        const sessions = qishuiStore(currentDevice, saved);
        const api = create(sessions);
        const renewal = op === 'audio' && saved && saved.expiresAt < now() + 3600000
            ? await api.request('login_status', {}) : null;
        let result = renewal && !renewal.ok ? renewal : await api.request(op, params);
        if (op === 'audio' && !result.ok && result.error.code === 'auth-required' && sessions.get()) {
            // A media/client-token rejection does not prove the listener's account ticket was revoked.
            const accountStatus = await api.request('login_status', {});
            if (accountStatus.ok && accountStatus.data) result = { ok: false, error: { ...result.error,
                code: 'unavailable', message: 'Qishui playback access was rejected, but the account session is valid' } };
            else if (!accountStatus.ok) result = accountStatus;
        }
        if (saved && sessions.revision) {
            if (!sessions.get()) cookies.push(...clearAccountCookies());
            else {
                const failure = save(sessions.get(), currentDevice);
                if (failure) return done(failure);
            }
        }
        if (op === 'login_status' && result.ok && sessions.get()) return done(success(userOf(sessions.get())));
        return done(result);
    };
}
