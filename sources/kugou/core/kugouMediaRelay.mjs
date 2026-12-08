import { allowOrigin } from '../../../cloud-functions/_shared/originGuard.mjs';

// Stream only this CDN's signed audio paths over its working HTTP transport; the browser uses same-origin HTTPS.
const HOST = 'fs.youthandroid2.kugou.com';
const MAX_BYTES = 256 * 1024 * 1024;
const responseHeaders = { 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };
const fail = status => new Response(null, { status, headers: responseHeaders });

export function kugouMediaTarget(raw) {
    try {
        const url = new URL(raw);
        if (!['http:', 'https:'].includes(url.protocol) || url.hostname !== HOST || url.port || url.username
            || url.password || url.hash || url.search || url.href.length > 4096
            || !/^\/\d{12}\/[a-f0-9]{32}\/[a-z0-9/_.%~-]+\.(?:mp3|flac|m4a|aac|ogg|wav)$/i.test(url.pathname)) return null;
        url.protocol = 'http:';
        return url;
    } catch { return null; }
}

export async function serveKugouMedia(request, fetchImpl = fetch) {
    if (!['GET', 'HEAD'].includes(request.method)) return fail(405);
    if (!allowOrigin(request)) return fail(403);
    const url = new URL(request.url);
    if ([...url.searchParams.keys()].some(key => key !== 'url') || url.searchParams.getAll('url').length !== 1) return fail(400);
    const target = kugouMediaTarget(url.searchParams.get('url'));
    if (!target) return fail(403);
    const headers = new Headers();
    const range = request.headers.get('range');
    if (range) {
        const match = /^bytes=(\d{1,12})-(\d{0,12})$|^bytes=-(\d{1,12})$/.exec(range);
        if (!match || (match[1] && match[2] && Number(match[2]) < Number(match[1])) || match[3] === '0') return fail(416);
        headers.set('Range', range);
        const ifRange = request.headers.get('if-range');
        if (ifRange && ifRange.length <= 200) headers.set('If-Range', ifRange);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    let upstream;
    try {
        upstream = await fetchImpl(target.href, { method: request.method, headers, credentials: 'omit', redirect: 'error', signal: controller.signal });
    } catch { return fail(502); }
    finally { clearTimeout(timer); }
    const out = new Headers(responseHeaders);
    if (upstream.status === 416) {
        const contentRange = upstream.headers.get('content-range');
        if (/^bytes \*\/\d+$/.test(contentRange ?? '')) out.set('Content-Range', contentRange);
        await upstream.body?.cancel();
        return new Response(null, { status: 416, headers: out });
    }
    const type = (upstream.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    const length = upstream.headers.get('content-length') ?? '';
    const contentRange = upstream.headers.get('content-range');
    if (![200, 206].includes(upstream.status) || (!type.startsWith('audio/') && type !== 'application/octet-stream')
        || !/^\d{1,12}$/.test(length) || Number(length) > MAX_BYTES
        || (upstream.status === 206 && !/^bytes \d+-\d+\/\d+$/.test(contentRange ?? ''))) {
        await upstream.body?.cancel();
        return fail(502);
    }
    out.set('Content-Type', type);
    out.set('Content-Length', length);
    if (contentRange && upstream.status === 206) out.set('Content-Range', contentRange);
    if (upstream.headers.get('accept-ranges')?.includes('bytes') || upstream.status === 206) out.set('Accept-Ranges', 'bytes');
    for (const name of ['etag', 'last-modified']) {
        const value = upstream.headers.get(name);
        if (value) out.set(name, value);
    }
    return new Response(request.method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers: out });
}
