import { openBodian, sealBodian, validBodianSecret } from './bodianSession.mjs';
import { fetchBodianMedia } from '../../sources/bodian/core/bodianWebMediaFetch.mjs';
import { allowedBodianAudio } from '../../sources/bodian/core/bodianMediaTarget.mjs';
export { allowedBodianAudio } from '../../sources/bodian/core/bodianMediaTarget.mjs';

// The browser's audio graph requires CORS. Only relay a short-lived capability minted for an SDK-authorized HTTPS URL.
const RANGE_MAX = 1024 * 1024;
const MEDIA_LIFE = 10 * 60 * 1000;
const noStore = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
export function bodianMediaFailure(status, stage = 'request', exception) {
    const headers = { ...noStore, 'X-Folia-Bodian-Error': stage };
    const code = exception?.cause?.code ?? exception?.code;
    // Emit only a bounded machine code; exception messages may contain signed URLs.
    if (typeof code === 'string' && /^[A-Z][A-Z0-9_]{0,63}$/.test(code)) headers['X-Folia-Bodian-Error-Code'] = code;
    return new Response(null, { status, headers });
}
const error = bodianMediaFailure;

export function bodianAudioRoute(upstream, secret) {
    const url = allowedBodianAudio(upstream);
    if (!url || !validBodianSecret(secret)) return null;
    const key = sealBodian({ url: url.href, deviceId: '0'.repeat(32), exp: Date.now() + MEDIA_LIFE }, secret, 'media');
    return '/api/bodian-media?k=' + key;
}

export function bodianRange(value) {
    const m = /^bytes=(\d{1,12})-(\d{0,12})$/.exec(value ?? 'bytes=0-');
    if (!m) return null;
    const start = Number(m[1]);
    const askedEnd = m[2] ? Number(m[2]) : start + RANGE_MAX - 1;
    const end = Math.min(askedEnd, start + RANGE_MAX - 1);
    return end >= start ? { start, end } : null;
}

export async function serveBodianAudio(request, token, secret, fetchImpl = fetchBodianMedia) {
    const capsule = openBodian(token, secret, 'media');
    const url = allowedBodianAudio(capsule?.url);
    if (!url) return error(404);
    const range = bodianRange(request.headers.get('range'));
    if (!range) return error(416);
    try {
        const r = await fetchImpl(url, {
            redirect: 'manual', signal: AbortSignal.timeout(12000),
            headers: { Range: `bytes=${range.start}-${range.end}`, 'Accept-Encoding': 'identity' },
        });
        const reject = (status, stage) => { void r.body?.cancel().catch(() => {}); return error(status, stage); };
        if (r.status === 416) return reject(416);
        if (r.status !== 206) return reject(502, 'audio-status');
        const mime = r.headers.get('content-type')?.split(';')[0]?.toLowerCase();
        if (!['audio/mpeg', 'audio/mp3', 'audio/flac', 'audio/x-flac', 'audio/mp4', 'application/octet-stream'].includes(mime ?? '')) return reject(502, 'audio-type');
        const contentRange = r.headers.get('content-range') ?? '';
        const matched = /^bytes (\d+)-(\d+)\/(\d+)$/.exec(contentRange);
        const length = r.headers.get('content-length');
        if (!matched || Number(matched[1]) !== range.start || Number(matched[2]) > range.end
            || Number(matched[3]) <= Number(matched[2]) || Number(matched[2]) < range.start
            || !r.body) return reject(502, 'audio-range');
        const bytes = Number(matched[2]) - range.start + 1;
        if (length !== null && Number(length) !== bytes) return reject(502, 'audio-size');
        const body = await readBounded(r.body, bytes);
        if (!body || body.byteLength !== bytes) return error(502, 'audio-body');
        // A bounded body is portable across gateways that otherwise buffer a returned stream.
        return new Response(body, { status: 206, headers: {
            ...noStore, 'Content-Type': mime === 'application/octet-stream' ? 'audio/mpeg' : mime,
            'Accept-Ranges': 'bytes', 'Content-Range': contentRange, 'Content-Length': String(bytes),
        } });
    } catch (exception) { return error(502, 'audio-fetch-or-read', exception); }
}

// Do not trust Content-Length to enforce bounds: chunked CDN responses can omit it.
export async function readBounded(stream, maximum) {
    if (!stream) return null;
    const reader = stream.getReader();
    const result = new Uint8Array(maximum);
    let offset = 0;
    try {
        while (true) {
            const { done, value } = await reader.read();
            if (done) return result.subarray(0, offset);
            if (offset + value.byteLength > maximum) {
                void reader.cancel().catch(() => {});
                return null;
            }
            result.set(value, offset);
            offset += value.byteLength;
        }
    } finally { reader.releaseLock(); }
}
