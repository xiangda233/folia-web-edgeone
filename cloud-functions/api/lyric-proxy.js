import { allowOrigin } from '../_shared/originGuard.mjs';
import {
    LYRIC_FALLBACK_RELAY_USE, LYRIC_RELAY_TABLE, lyricFallbackRelayPlatforms,
    lyricRelayResponseHeaders, relayLyricFallbackRequest,
} from '../../shared/lyricRelay.mjs';

// Keep EdgeOne's existing playback and cover routes separate from the anonymous lyric allowlist.
export async function onRequest({ request, env = {} }) {
    const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
    const fail = (status, error) => Response.json({ error }, { status, headers });
    const url = new URL(request.url);
    // GET forwards no browser credentials; POST must be same-origin.
    if (!allowOrigin(request, request.method === 'GET')) {
        return fail(403, 'Forbidden origin');
    }
    if (!['GET', 'POST'].includes(request.method)) return fail(405, 'Method not allowed');
    const raw = url.searchParams.get('url');
    if (!raw) return fail(400, 'Missing url parameter');
    if (url.searchParams.get('use') === LYRIC_FALLBACK_RELAY_USE) {
        if (Number(request.headers.get('content-length')) > LYRIC_RELAY_TABLE.maxRequestBytes) {
            return fail(413, 'Request too large');
        }
        const answer = await relayLyricFallbackRequest({
            targetUrl: raw,
            method: request.method,
            readHeader: name => request.headers.get(name),
            body: request.method === 'POST' ? new Uint8Array(await request.arrayBuffer()) : undefined,
            platforms: lyricFallbackRelayPlatforms({ FOLIA_LYRIC_FALLBACK_PLATFORMS: env.FOLIA_LYRIC_FALLBACK_PLATFORMS }),
        });
        return new Response([204, 205, 304].includes(answer.status) ? null : answer.body, {
            status: answer.status, headers: { ...headers, ...lyricRelayResponseHeaders(answer) },
        });
    }
    let target;
    try { target = new URL(raw); } catch { return fail(400, 'Invalid URL'); }
    // The existing KuGou provider's fixed, public legacy play-info fallback (not an arbitrary mobile-site relay).
    const kugouLegacy = target.origin === 'https://m.kugou.com' && target.pathname === '/app/i/getSongInfo.php'
        && target.searchParams.get('cmd') === 'playInfo' && /^[a-f0-9]{32}$/i.test(target.searchParams.get('hash') ?? '')
        && [...target.searchParams.keys()].length === 2;
    if (kugouLegacy) {
        if (request.method !== 'GET' || target.username || target.password || target.hash) return fail(403, 'Forbidden target');
        try {
            const response = await fetch(target, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000), headers: {
                'User-Agent': 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/124.0.0.0 Mobile Safari/537.36',
            } });
            const text = await response.text();
            if (text.length > 262144) return fail(502, 'Unexpected upstream response');
            const body = JSON.parse(text);
            if (!body || typeof body !== 'object' || Array.isArray(body)) return fail(502, 'Unexpected upstream response');
            // This PHP endpoint labels its JSON as text/html; parse it and emit JSON rather than forwarding HTML.
            return Response.json(body, { status: response.status, headers });
        } catch { return fail(502, 'Proxy request failed'); }
    }
    // KuGou public search and raster covers only. Never forward account headers or arbitrary URLs.
    const kugouSearch = target.hostname === 'complexsearch.kugou.com' && target.pathname === '/v2/search/song'
        && ['http:', 'https:'].includes(target.protocol) && !target.port
        && target.searchParams.get('userid') === '0' && !target.searchParams.get('token');
    const kugouCover = target.protocol === 'https:' && !target.port
        && /(?:^|\.)(?:kgimg\.com|kugou\.com)$/.test(target.hostname)
        && /\.(?:jpg|jpeg|png|webp|gif)$/i.test(target.pathname)
        && !target.search;
    if (kugouSearch || kugouCover) {
        if (request.method !== 'GET' || target.username || target.password || target.hash) return fail(403, 'Forbidden target');
        try {
            const upstreamHeaders = new Headers();
            if (kugouSearch) {
                target.protocol = 'https:';
                for (const key of ['KG-Rec', 'KG-RC', 'KG-CLIENTTIMEMS', 'mid']) {
                    const value = request.headers.get(key);
                    if (value && /^[a-zA-Z0-9-]{1,64}$/.test(value)) upstreamHeaders.set(key, value);
                }
                upstreamHeaders.set('x-router', 'complexsearch.kugou.com');
                upstreamHeaders.set('User-Agent', 'Android14-1070-11070-201-0-SearchSong-wifi');
                if ([...target.searchParams.keys()].some(key => !['sorttype','keyword','pagesize','page','userid','appid','token','clienttime','iscorrection','uuid','mid','dfid','clientver','platform','signature'].includes(key))) return fail(403, 'Forbidden parameters');
            }
            const response = await fetch(target, { headers: upstreamHeaders, redirect: 'error', signal: AbortSignal.timeout(15000) });
            const type = (response.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
            if (kugouCover ? !['image/jpeg','image/png','image/webp','image/gif'].includes(type) : !['application/json','text/plain','text/javascript','application/javascript'].includes(type)) return fail(502, 'Unexpected upstream response');
            return new Response(response.body, { status: response.status, headers: { ...headers, 'Content-Type': kugouCover ? type : 'text/plain; charset=utf-8' } });
        } catch { return fail(502, 'Proxy request failed'); }
    }
    if (target.origin !== 'https://u.y.qq.com' || target.pathname !== '/cgi-bin/musicu.fcg'
        || target.username || target.password || target.hash) {
        return fail(403, 'Forbidden target');
    }
    try {
        const upstreamHeaders = new Headers({
            'Accept': 'application/json',
            'Cookie': 'tmeLoginType=-1;',
            'User-Agent': 'okhttp/3.14.9',
        });
        const init = { method: request.method, headers: upstreamHeaders, redirect: 'error', signal: AbortSignal.timeout(15000) };
        if (request.method === 'POST') {
            upstreamHeaders.set('Content-Type', 'application/json');
            init.body = await request.arrayBuffer();
            if (init.body.byteLength > 262144) return fail(413, 'Request too large');
        }
        const response = await fetch(target, init);
        const type = response.headers.get('content-type') ?? '';
        if (!/application\/json|text\/plain|text\/javascript|application\/javascript/i.test(type)) {
            return fail(502, 'Unexpected upstream response');
        }
        return new Response(response.body, { status: response.status, headers: { ...headers, 'Content-Type': 'text/plain; charset=utf-8' } });
    } catch {
        return fail(502, 'Proxy request failed');
    }
}
