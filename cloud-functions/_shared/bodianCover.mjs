import { createHmac, timingSafeEqual } from 'node:crypto';
import { validBodianSecret } from './bodianSession.mjs';
import { bodianMediaFailure, readBounded } from './bodianAudio.mjs';
import { fetchBodianMedia } from '../../sources/bodian/core/bodianWebMediaFetch.mjs';

const MAX_COVER_BYTES = 2 * 1024 * 1024;
const coverHost = /^img[1-9](?:\.(?:sycdn|kwcdn))?\.kuwo\.cn$/;
const coverPath = /^\/star\/(?:(?:albumcover|starheads)\/\d{2,4}\/(?:[a-zA-Z0-9_-]+\/){0,4}[a-zA-Z0-9_.-]+|userpl2015\/\d{1,3}\/\d{1,3}\/\d{10,16}_\d{1,20}_\d{2,4})\.(?:jpg|jpeg|png|webp)$/i;
const coverFields = new Set(['albumPic', 'albumPic120', 'artistPic', 'pic', 'creatorIcon', 'avatarUrl', 'headImg']);
const imageTypes = new Set(['image/jpeg', 'image/png', 'image/webp']);
const headers = { 'Cache-Control': 'private, max-age=1800', 'X-Content-Type-Options': 'nosniff' };
const failure = bodianMediaFailure;

export function bodianCoverUrl(value) {
    if (typeof value !== 'string' || value.length > 600) return null;
    try {
        const candidate = new URL(value.startsWith('//') ? 'https:' + value : value);
        if (!['http:', 'https:'].includes(candidate.protocol) || candidate.username || candidate.password
            || candidate.port || !coverHost.test(candidate.hostname) || !coverPath.test(candidate.pathname)
            || candidate.search || candidate.hash) return null;
        // Kuwo publishes the same /star files on its image mirrors. Nested mirrors may
        // have a certificate that does not cover their hostname, or be HTTP only.
        const host = candidate.hostname.split('.')[0] + '.kuwo.cn';
        return new URL('https://' + host + candidate.pathname);
    } catch { return null; }
}

const sign = (encoded, secret) => createHmac('sha256', secret).update('bodian-cover-v1:' + encoded).digest();
function coverToken(url, secret) {
    const encoded = Buffer.from(url.href).toString('base64url');
    return encoded + '.' + sign(encoded, secret).toString('base64url');
}

export function rewriteBodianCovers(value, secret, depth = 0) {
    if (!validBodianSecret(secret) || !value || typeof value !== 'object' || depth > 12) return value;
    if (Array.isArray(value)) return value.map(item => rewriteBodianCovers(item, secret, depth + 1));
    return Object.fromEntries(Object.entries(value).map(([key, item]) => {
        const url = coverFields.has(key) ? bodianCoverUrl(item) : null;
        if (!url) return [key, rewriteBodianCovers(item, secret, depth + 1)];
        // These publishable picture paths carry no account credentials. Keep a strict
        // signed allowlist anyway; the endpoint is not a general-purpose image proxy.
        const token = coverToken(url, secret);
        return [key, '/api/bodian/cover?k=' + token];
    }));
}

export async function serveBodianCover(token, secret, fetchImpl = fetchBodianMedia) {
    if (!validBodianSecret(secret) || typeof token !== 'string' || token.length > 900) return failure(404);
    const match = /^([\w-]+)\.([\w-]{43})$/.exec(token);
    if (!match) return failure(404);
    const [, encoded, tag] = match;
    const signature = Buffer.from(tag, 'base64url');
    if (signature.length !== 32 || signature.toString('base64url') !== tag
        || !timingSafeEqual(signature, sign(encoded, secret))) return failure(404);
    const url = bodianCoverUrl(Buffer.from(encoded, 'base64url').toString());
    if (!url) return failure(404);
    try {
        const remote = await fetchImpl(url, { redirect: 'manual', signal: AbortSignal.timeout(10000) });
        const type = remote.headers.get('content-type')?.split(';')[0]?.toLowerCase();
        if (remote.status !== 200 || !imageTypes.has(type) || Number(remote.headers.get('content-length')) > MAX_COVER_BYTES) {
            void remote.body?.cancel().catch(() => {});
            return failure(502, remote.status !== 200 ? 'cover-status' : !imageTypes.has(type) ? 'cover-type' : 'cover-size');
        }
        const body = await readBounded(remote.body, MAX_COVER_BYTES);
        if (!body?.byteLength) return failure(502, 'cover-body');
        return new Response(body, { headers: { ...headers, 'Content-Type': type } });
    } catch (exception) { return failure(502, 'cover-fetch-or-read', exception); }
}
