import { allowOrigin } from '../../../cloud-functions/_shared/originGuard.mjs';
import { allowedBodianAudio } from './bodianMediaTarget.mjs';

// Authenticate the existing short-lived media capability, then stream complete audio without Cloud Functions buffering.
const MAX_BYTES = 256 * 1024 * 1024;
const headers = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer', 'X-Folia-Bodian-Relay': 'stream' };
const fail = (status, stage) => new Response(null, { status, headers: { ...headers, 'X-Folia-Bodian-Error': stage } });
const text = new TextEncoder();

async function mediaTarget(token, secret) {
    if (typeof secret !== 'string' || !/^[a-f0-9]{64}$/i.test(secret)
        || typeof token !== 'string' || token.length > 3800 || !/^[\w-]+$/.test(token)) return null;
    try {
        const bytes = Uint8Array.from(atob(token.replace(/-/g, '+').replace(/_/g, '/')), char => char.charCodeAt(0));
        if (bytes.length <= 28) return null;
        const encrypted = new Uint8Array(bytes.length - 12);
        encrypted.set(bytes.subarray(28));
        encrypted.set(bytes.subarray(12, 28), bytes.length - 28);
        const digest = await crypto.subtle.digest('SHA-256', text.encode('folia-bodian-v1:' + secret));
        const key = await crypto.subtle.importKey('raw', digest, { name: 'AES-GCM' }, false, ['decrypt']);
        const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12),
            additionalData: text.encode('media'), tagLength: 128 }, key, encrypted);
        const value = JSON.parse(new TextDecoder().decode(plain));
        if (!Number.isFinite(value.exp) || value.exp <= Date.now() || value.deviceId !== '0'.repeat(32)) return null;
        return allowedBodianAudio(value.url);
    } catch { return null; }
}

// Fail a truncated or oversized stream instead of storing its first fragment as a complete track.
function mediaBody(body, expected, signal, onClose) {
    const reader = body.getReader();
    let received = 0;
    let stopped = false;
    let output;
    const release = () => { signal.removeEventListener('abort', abort); onClose(); };
    const abort = () => {
        if (stopped) return;
        stopped = true;
        release();
        void reader.cancel().catch(() => {}).finally(() => reader.releaseLock());
        output.error(new Error('Bodian media cancelled'));
    };
    return new ReadableStream({
        start(controller) {
            output = controller;
            signal.addEventListener('abort', abort, { once: true });
            if (signal.aborted) abort();
        },
        async pull(controller) {
            try {
                const { done, value } = await reader.read();
                if (stopped) return;
                if (done) {
                    stopped = true;
                    release();
                    reader.releaseLock();
                    if (received !== expected) controller.error(new Error('Incomplete Bodian media'));
                    else controller.close();
                    return;
                }
                received += value.byteLength;
                if (received > expected) {
                    stopped = true;
                    release();
                    try { await reader.cancel(); }
                    finally { reader.releaseLock(); controller.error(new Error('Oversized Bodian media')); }
                } else controller.enqueue(value);
            } catch {
                if (stopped) return;
                stopped = true;
                release();
                reader.releaseLock();
                controller.error(new Error('Bodian media stream failed'));
            }
        },
        async cancel(reason) {
            if (stopped) return;
            stopped = true;
            release();
            try { await reader.cancel(reason); } finally { reader.releaseLock(); }
        },
    });
}

export async function serveBodianMedia(request, env, fetchImpl = fetch) {
    if (env?.BODIAN_WEB_PREVIEW !== 'true') return fail(404, 'disabled');
    if (!['GET', 'HEAD'].includes(request.method)) return fail(405, 'method');
    if (!allowOrigin(request)) return fail(403, 'origin');
    const url = new URL(request.url);
    if (url.searchParams.getAll('k').length !== 1 || [...url.searchParams.keys()].some(key => key !== 'k')) return fail(400, 'parameters');
    const target = await mediaTarget(url.searchParams.get('k'), env.BODIAN_SESSION_SECRET);
    if (!target) return fail(404, 'capability');
    const outgoing = new Headers({ 'Accept-Encoding': 'identity' });
    const range = request.headers.get('range');
    let requested;
    if (range) {
        requested = /^bytes=(\d{1,12})-(\d{0,12})$|^bytes=-(\d{1,12})$/.exec(range);
        if (!requested || (requested[2] && Number(requested[2]) < Number(requested[1]))
            || requested[3] === '0') return fail(416, 'range');
        outgoing.set('Range', range);
        const ifRange = request.headers.get('if-range');
        if (ifRange && ifRange.length <= 200) outgoing.set('If-Range', ifRange);
    }
    const controller = new AbortController();
    const incoming = request.signal;
    const abort = () => controller.abort();
    const release = () => incoming?.removeEventListener?.('abort', abort);
    if (incoming?.aborted) return fail(408, 'cancelled');
    incoming?.addEventListener?.('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(), 15000);
    let upstream;
    try {
        upstream = await fetchImpl(target.href, { method: request.method, headers: outgoing,
            credentials: 'omit', redirect: 'error', signal: controller.signal });
    } catch { release(); return fail(incoming?.aborted ? 408 : 502, incoming?.aborted ? 'cancelled' : 'upstream-network'); }
    finally { clearTimeout(timer); }
    const discard = () => { release(); return upstream.body?.cancel().catch(() => {}); };
    if (controller.signal.aborted) { await discard(); return fail(incoming?.aborted ? 408 : 502, 'cancelled'); }
    const reject = async stage => { await discard(); return fail(502, stage); };
    const out = new Headers(headers);
    const contentRange = upstream.headers.get('content-range');
    if (upstream.status === 416) {
        await discard();
        if (/^bytes \*\/\d+$/.test(contentRange ?? '')) out.set('Content-Range', contentRange);
        return new Response(null, { status: 416, headers: out });
    }
    if (![200, 206].includes(upstream.status) || (upstream.status === 206 && !range)) return reject('upstream-status');
    const type = (upstream.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (!['audio/mpeg', 'audio/mp3', 'audio/flac', 'audio/x-flac', 'audio/mp4', 'application/octet-stream'].includes(type)) return reject('upstream-type');
    const declared = upstream.headers.get('content-length');
    if (declared !== null && !/^\d{1,12}$/.test(declared)) return reject('upstream-size');
    let length = declared === null ? null : Number(declared);
    if (upstream.status === 206) {
        const match = /^bytes (\d{1,12})-(\d{1,12})\/(\d{1,12})$/.exec(contentRange ?? '');
        if (!match) return reject('upstream-range');
        const [, first, last, total] = match.map(Number);
        const expectedStart = requested[3] ? Math.max(0, total - Number(requested[3])) : Number(requested[1]);
        const expectedEnd = requested[3] || !requested[2] ? total - 1 : Math.min(total - 1, Number(requested[2]));
        if (first !== expectedStart || last > expectedEnd || last < first || total <= last || total > MAX_BYTES
            || (length !== null && length !== last - first + 1)) return reject('upstream-range');
        length = last - first + 1;
        out.set('Content-Range', contentRange);
    }
    if (length === null || length < 1 || length > MAX_BYTES || (request.method === 'GET' && !upstream.body)) return reject('upstream-size');
    out.set('Content-Type', type);
    out.set('Content-Length', String(length));
    out.set('Accept-Ranges', 'bytes');
    for (const name of ['etag', 'last-modified']) {
        const value = upstream.headers.get(name);
        if (value) out.set(name, value);
    }
    if (request.method === 'HEAD') release();
    return new Response(request.method === 'HEAD' ? null : mediaBody(upstream.body, length, controller.signal, release), { status: upstream.status, headers: out });
}
