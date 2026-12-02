import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { allowOrigin } from '../../_shared/originGuard.mjs';

// Match the original web transport's operation map; no arbitrary module or URL dispatch.
const routes = new Set(["register/dev","login/qr/key","login/qr/create","login/qr/check","logout","user/detail","user/vip/detail","youth/union/vip","youth/day/vip","youth/day/vip/upgrade","user/playlist","user/cloud","user/cloud/url","user/listen","search","audio","krm/audio","song/url","song/url/new","song/climax","search/lyric","lyric","playlist/track/all","playlist/detail","album/detail","album/songs","artist/detail","artist/albums","artist/audios","everyday/recommend","everyday/history","personal/fm","top/card/youth","playlist/add","playlist/del","playlist/tracks/add","playlist/tracks/del"]);
const publicRoutes = new Set(['search', 'audio', 'krm/audio', 'search/lyric', 'lyric', 'album/detail', 'artist/detail']);
const deviceKeys = ['KUGOU_API_PLATFORM', 'KUGOU_API_GUID', 'KUGOU_API_MID', 'KUGOU_API_DEV', 'KUGOU_API_MAC', 'KUGOU_API_WEBGL'];
const sessionKeys = new Set([...deviceKeys, 'token', 'userid', 'user_id', 'dfid', 'vip_token', 'vip_type', 'viptype']);
const blocked = /^(cookie|proxy|realip|ip|randomcnip|url|baseurl|domain|headers|request|crypto|__proto__|constructor|prototype|platform|signature|notSignature|clearDefaultParams)$/i;
const json = (body, status = 200) => Response.json(body, { status, headers: { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' } });

function readCookies(raw) {
    const values = Object.create(null);
    for (const entry of raw.split(';')) {
        const i = entry.indexOf('=');
        const key = entry.slice(0, i).trim();
        const value = entry.slice(i + 1).trim();
        if (i > 0 && sessionKeys.has(key) && value && value.length <= 8192 && !/[\r\n]/.test(value)) values[key] = value;
    }
    return values;
}

function deviceCookie(cookie) {
    const guid = /^[A-Fa-f0-9]{32}$/.test(cookie.KUGOU_API_GUID || '') ? cookie.KUGOU_API_GUID : randomUUID().replace(/-/g, '').toUpperCase();
    const mid = BigInt('0x' + createHash('md5').update(guid).digest('hex')).toString(10);
    return {
        ...cookie,
        KUGOU_API_PLATFORM: 'lite',
        KUGOU_API_GUID: guid,
        KUGOU_API_MID: mid,
        KUGOU_API_DEV: /^[A-Fa-f0-9]{10}$/.test(cookie.KUGOU_API_DEV || '') ? cookie.KUGOU_API_DEV : randomBytes(5).toString('hex').toUpperCase(),
        KUGOU_API_MAC: '02:00:00:00:00:00',
        KUGOU_API_WEBGL: /^\d{1,20}$/.test(cookie.KUGOU_API_WEBGL || '') ? cookie.KUGOU_API_WEBGL : BigInt('0x' + randomBytes(8).toString('hex')).toString(10),
    };
}

export async function onRequest({ request }) {
    const url = new URL(request.url);
    const prefix = '/api/kugou/';
    if (!url.pathname.startsWith(prefix)) return json({ error: 'Not found' }, 404);
    const route = url.pathname.slice(prefix.length);
    if (!routes.has(route)) return json({ error: 'Not found' }, 404);
    if (!['GET', 'POST'].includes(request.method)) return json({ error: 'Method not allowed' }, 405);
    const credential = request.headers.get('X-Folia-Music-Cookie') || '';
    const publicRead = request.method === 'GET' && publicRoutes.has(route) && !credential
        && ![...url.searchParams.keys()].some(key => /^(cookie|token|vip_token|userid|user_id|dfid)$/i.test(key));
    if (!allowOrigin(request, publicRead)) return json({ error: 'Forbidden origin' }, 403);
    if (request.method === 'GET' && !publicRead) return json({ error: 'Use POST' }, 400);
    if ([...url.searchParams.keys()].some(key => /^(cookie|token|vip_token|dfid)$/i.test(key))) return json({ error: 'Credentials must not be in URL' }, 400);
    if (credential.length > 16384) return json({ error: 'Request too large' }, 413);
    try {
        const params = Object.create(null);
        let entries = [...url.searchParams];
        if (request.method === 'POST') {
            const raw = await request.text();
            if (raw.length > 65536) return json({ error: 'Request too large' }, 413);
            let body;
            try { body = JSON.parse(raw); } catch { return json({ error: 'Invalid JSON' }, 400); }
            if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'Invalid parameters' }, 400);
            entries = entries.concat(Object.entries(body));
        }
        for (const [key, value] of entries) {
            if (blocked.test(key)) continue;
            if (typeof value !== 'string') return json({ error: 'Invalid parameter' }, 400);
            params[key] = value;
        }
        let cookie;
        try { cookie = deviceCookie(readCookies(decodeURIComponent(credential))); }
        catch { return json({ error: 'Invalid credential encoding' }, 400); }
        params.cookie = cookie;
        // The pinned SDK uses a process-wide platform setting, constant for every invocation.
        process.env.platform = 'lite';
        const loaded = await import('kugoumusicapi');
        const api = loaded.default ?? loaded;
        const name = route.replaceAll('/', '_');
        if (!Object.hasOwn(api, name) || typeof api[name] !== 'function') return json({ error: 'Unavailable operation' }, 501);
        let answer;
        try { answer = await api[name](params); }
        catch (failure) {
            // Never serialize axios errors: they contain request configuration and credentials.
            const body = failure?.body;
            const code = Number(body?.error_code ?? body?.errcode);
            if (Number.isFinite(code) && code !== 0) return json({ status: 0, error_code: code }, code === 20028 ? 200 : 502);
            return json({ error: 'KuGou upstream request failed' }, 502);
        }
        const body = answer?.body;
        if (!body || typeof body !== 'object' || Array.isArray(body) || Buffer.isBuffer(body)) return json({ error: 'Invalid upstream response' }, 502);
        const confirmed = route === 'login/qr/check' && Number(body?.data?.status) === 4 && Boolean(body?.data?.token && (body.data.userid || body.data.user_id));
        const next = Object.create(null);
        for (const key of deviceKeys) next[key] = cookie[key];
        if (cookie.dfid) next.dfid = cookie.dfid;
        const rawCookies = [...(Array.isArray(answer.cookie) ? answer.cookie : []), ...(Array.isArray(body.cookie) ? body.cookie : typeof body.cookie === 'string' ? body.cookie.split(';') : [])];
        for (const [key, value] of Object.entries(readCookies(rawCookies.join(';')))) {
            if (key === 'dfid' || confirmed) next[key] = value;
        }
        const safe = { ...body };
        delete safe.cookie;
        if (safe.data && typeof safe.data === 'object' && !Array.isArray(safe.data)) {
            safe.data = { ...safe.data };
            delete safe.data.cookie;
            if (!confirmed) {
                delete safe.data.token;
                delete safe.data.vip_token;
            }
        }
        if (!confirmed) {
            delete safe.token;
            delete safe.vip_token;
        }
        return json({ ...safe, cookie: Object.entries(next).map(([key, value]) => key + '=' + value) });
    } catch {
        return json({ error: 'KuGou adapter failed' }, 502);
    }
}
