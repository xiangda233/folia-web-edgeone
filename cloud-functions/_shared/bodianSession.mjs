import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { request as httpsRequest } from 'node:https';
import { Readable } from 'node:stream';

// Bodian SDK 0.1.2 owns the QR exchange; the host only persists the pending flow and account across invocations.
const QR_PATH = '/api/ucenter/login/qrCode';
const FLOW_LIFE = 300_000;
const ACCOUNT_LIFE = 7 * 86_400_000;
export const FLOW_COOKIE = '__Host-folia-bodian-qr';
export const ACCOUNT_COOKIE = '__Host-folia-bodian';
export const authOperations = new Set(['login_qr_key', 'login_qr_create', 'login_qr_check', 'login_qr_cancel', 'login_status', 'logout']);
const isDevice = device => typeof device === 'string' && /^[a-f0-9]{32}$/.test(device);
const cryptoKey = secret => createHash('sha256').update('folia-bodian-v1:').update(secret).digest();
export const validBodianSecret = secret => typeof secret === 'string' && /^[a-f0-9]{64}$/i.test(secret);

export function sealBodian(value, secret, kind) {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', cryptoKey(secret), iv);
    cipher.setAAD(Buffer.from(kind));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value)), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString('base64url');
}
export function openBodian(token, secret, kind, now = Date.now()) {
    if (!validBodianSecret(secret) || !token || token.length > 3800 || !/^[\w-]+$/.test(token)) return null;
    try {
        const bytes = Buffer.from(token, 'base64url');
        const decipher = createDecipheriv('aes-256-gcm', cryptoKey(secret), bytes.subarray(0, 12));
        decipher.setAAD(Buffer.from(kind));
        decipher.setAuthTag(bytes.subarray(12, 28));
        const result = JSON.parse(Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8'));
        return Number.isFinite(result?.exp) && result.exp > now && isDevice(result.deviceId) ? result : null;
    } catch { return null; }
}
export const readBodianCookie = (request, name) => request.headers.get('cookie')?.split(';').map(value => value.trim())
    .find(value => value.startsWith(name + '='))?.slice(name.length + 1);
export function bodianCookie(name, value = '', seconds = 0) {
    return `${name}=${value}; Path=/; Max-Age=${Math.floor(seconds)}; Secure; HttpOnly; SameSite=Strict`;
}
export function readBodianAccount(request, secret) {
    const account = openBodian(readBodianCookie(request, ACCOUNT_COOKIE), secret, 'account');
    const s = account?.session;
    return s && /^[1-9]\d{0,19}$/.test(s.uid) && s.user?.id === s.uid && typeof s.token === 'string' && s.token
        ? account : null;
}
export function bodianSessions(previous = null) {
    let value = previous;
    let revision = 0;
    return { get: () => value, get revision() { return revision; },
        set(next) { value = next; revision++; }, clear() { value = null; revision++; } };
}

// Seed only the SDK's local pending-key record using an authenticated key it previously issued.
// The real status and authorization exchange still go to Bodian and are never synthesized here.
function restoreSdkFactory(key) {
    let restorePending = true;
    return (options, respond) => {
        const url = new URL(options.url);
        if (restorePending && options.method === 'GET' && url.origin === 'https://bd-api.kuwo.cn' && url.pathname === QR_PATH) {
            restorePending = false;
            const response = Readable.from([JSON.stringify({ code: 200, data: { qrCode: key } })]);
            response.statusCode = 200;
            response.headers = {};
            const fake = new EventEmitter();
            fake.setHeader = () => {};
            fake.destroy = () => response.destroy();
            fake.end = () => queueMicrotask(() => respond(response));
            return fake;
        }
        const req = httpsRequest(url, { method: options.method }, respond);
        // The SDK's requestFactory path expects its host to handle body length.
        const end = req.end.bind(req);
        req.end = body => {
            if (body) req.setHeader('Content-Length', Buffer.byteLength(body));
            return end(body);
        };
        return req;
    };
}
const ok = data => ({ ok: true, data });
const expired = () => ok({ state: 'expired' });
const unavailable = message => ({ ok: false, error: { code: 'unavailable', message } });

export function createBodianAuth({ createApi, now = Date.now }) {
    return async (operation, params, request, secret) => {
        const cookies = [];
        const done = result => ({ result, cookies });
        if (!validBodianSecret(secret)) return done(unavailable('Bodian login needs BODIAN_SESSION_SECRET (64 hexadecimal characters)'));
        const account = readBodianAccount(request, secret);
        const flow = openBodian(readBodianCookie(request, FLOW_COOKIE), secret, 'qr', now());
        if (operation === 'login_status') return done(ok(account?.session.user ?? null));
        if (operation === 'logout') {
            cookies.push(bodianCookie(FLOW_COOKIE), bodianCookie(ACCOUNT_COOKIE));
            return done(ok(null));
        }
        if (operation === 'login_qr_key') {
            const deviceId = account?.deviceId ?? randomBytes(16).toString('hex');
            const answer = await createApi({ deviceId }).request('login_qr_key', {});
            if (!answer.ok) return done(answer);
            const qrKey = answer.data?.key, flowId = randomUUID();
            if (typeof qrKey !== 'string' || !qrKey || qrKey.length > 600) return done(unavailable('Bodian returned an invalid QR key'));
            cookies.push(bodianCookie(FLOW_COOKIE, sealBodian({ qrKey, flowId, deviceId, exp: now() + FLOW_LIFE }, secret, 'qr'), FLOW_LIFE / 1000));
            return done(ok({ key: flowId }));
        }
        if (!flow || typeof flow.qrKey !== 'string' || typeof flow.flowId !== 'string' || params.key !== flow.flowId) {
            return done(operation === 'login_qr_check' ? expired() : unavailable('Bodian QR code expired'));
        }
        if (operation === 'login_qr_cancel') {
            cookies.push(bodianCookie(FLOW_COOKIE));
            return done(ok(null));
        }
        const sessions = bodianSessions();
        const api = createApi({ deviceId: flow.deviceId, sessions, requestFactory: restoreSdkFactory(flow.qrKey) });
        const seed = await api.request('login_qr_key', {});
        if (!seed.ok || seed.data?.key !== flow.qrKey) return done(unavailable('Bodian QR state could not be restored'));
        const result = await api.request(operation, { key: flow.qrKey });
        if (operation === 'login_qr_check' && result.ok) {
            if (result.data?.state === 'confirmed') {
                const original = sessions.get();
                const uid = original?.uid;
                if (!/^[1-9]\d{0,19}$/.test(uid ?? '') || original.user?.id !== uid
                    || typeof original.token !== 'string' || !original.token || original.token.length > 1500) {
                    return done(unavailable('Bodian did not return a valid session'));
                }
                const session = { uid, token: original.token, user: { id: uid,
                    nickname: String(original.user.nickname ?? '').slice(0, 120),
                    avatarUrl: String(original.user.avatarUrl ?? '').slice(0, 480) } };
                const sealed = sealBodian({ session, deviceId: flow.deviceId, exp: now() + ACCOUNT_LIFE }, secret, 'account');
                if (sealed.length > 3800) return done(unavailable('Bodian session is too large'));
                cookies.push(bodianCookie(FLOW_COOKIE), bodianCookie(ACCOUNT_COOKIE, sealed, ACCOUNT_LIFE / 1000));
                return done(ok({ state: 'confirmed', user: session.user }));
            }
            if (result.data?.state === 'expired') cookies.push(bodianCookie(FLOW_COOKIE));
        }
        return done(result);
    };
}
