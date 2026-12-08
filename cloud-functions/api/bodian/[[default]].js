import { randomBytes } from 'node:crypto';
import { ACCOUNT_COOKIE, authOperations, bodianCookie, bodianSessions, createBodianAuth, readBodianAccount } from '../../_shared/bodianSession.mjs';
import { bodianAudioRoute, serveBodianAudio } from '../../_shared/bodianAudio.mjs';
import { rewriteBodianCovers, serveBodianCover } from '../../_shared/bodianCover.mjs';
import { allowOrigin } from '../../_shared/originGuard.mjs';
import { createBodianHttpApp } from '../../_shared/bodianHttp.mjs';

// The EdgeOne preview uses the same pinned read operations as the desktop source.
const prefix = '/api/bodian/';
const library = new Set(['user_playlists', 'user_albums', 'liked_songs']);
const catalog = new Set(['playlist_detail', 'playlist_tracks', 'album_detail', 'album_tracks', 'artist_detail', 'artist_songs', 'artist_albums']);
const recommendations = new Set(['recommendations', 'home_module', 'ai_playlist_detail', 'personal_fm']);
const paged = new Set(['search', ...library, 'playlist_tracks', 'album_tracks', 'artist_songs', 'artist_albums']);
const playlist = new Set(['playlist_detail', 'playlist_tracks']);
const supported = new Set(['search', 'song_detail', 'lyrics', 'audio', ...catalog, ...library, ...recommendations]);
const qualities = new Set(['standard', 'high', 'lossless', 'hires']);
const reply = (data, status, cookies = []) => {
    const headers = new Headers({ 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    for (const cookie of cookies) headers.append('Set-Cookie', cookie);
    return Response.json(data, { status, headers });
};
const fail = (code, message, status) => reply({ ok: false, error: { code, message } }, status);

export function bodianReadParams(operation, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    if (authOperations.has(operation)) {
        if (['login_qr_create', 'login_qr_check', 'login_qr_cancel'].includes(operation)) {
            return typeof input.key === 'string' && /^[a-f0-9-]{36}$/.test(input.key) ? { key: input.key } : null;
        }
        return {};
    }
    if (operation === 'recommendations' || operation === 'personal_fm') return {};
    if (operation === 'home_module') return input.moduleId === 1 ? { moduleId: 1 } : null;
    if (operation === 'ai_playlist_detail') {
        const { index } = input;
        return Number.isInteger(index) && index >= 0 && index <= 100 ? { index } : null;
    }
    const { limit = operation === 'search' ? 30 : 50, offset = 0 } = input;
    if (paged.has(operation) && (!Number.isInteger(limit) || limit < 1 || limit > 100
        || !Number.isInteger(offset) || offset < 0 || offset > (library.has(operation) ? 10000 : 3000))) return null;
    if (operation === 'search') {
        const { query } = input;
        if (typeof query !== 'string' || !query.trim() || query.length > 120) return null;
        return { query: query.trim(), limit, offset };
    }
    if (library.has(operation)) return { limit, offset };
    const { id, quality = 'standard', freeSign = '', source = 4 } = input;
    if (typeof id !== 'string' || !/^[1-9]\d{0,19}$/.test(id)) return null;
    if (operation === 'audio') {
        if (!Number.isSafeInteger(Number(id)) || !qualities.has(quality)
            || typeof freeSign !== 'string' || freeSign.length > 4096) return null;
        return { id, quality, freeSign };
    }
    if (playlist.has(operation) && ![1, 2, 3, 4, 5, 6].includes(source)) return null;
    return { id, ...(paged.has(operation) ? { limit, offset } : {}), ...(playlist.has(operation) ? { source } : {}) };
}

export function createBodianReadHandler(getApi, getFactory = loadFactory) {
    return async ({ request, env }) => {
        const url = new URL(request.url);
        if (!url.pathname.startsWith(prefix) || (env?.BODIAN_WEB_PREVIEW ?? process.env.BODIAN_WEB_PREVIEW) !== 'true') {
            return fail('unavailable', 'Bodian web preview is disabled', 404);
        }
        const operation = url.pathname.slice(prefix.length);
        const secret = env?.BODIAN_SESSION_SECRET ?? process.env.BODIAN_SESSION_SECRET;
        if (operation === 'media' || operation === 'cover') {
            if (request.method !== 'GET') return fail('unsupported', 'Use GET', 405);
            if (!allowOrigin(request)) return fail('unsupported', 'Forbidden origin', 403);
            const key = url.searchParams.get('k');
            return operation === 'media' ? serveBodianAudio(request, key, secret) : serveBodianCover(key, secret);
        }
        if (!supported.has(operation) && !authOperations.has(operation)) return fail('unsupported', 'Unsupported Bodian operation', 404);
        if (request.method !== 'POST') return fail('unsupported', 'Use POST', 405);
        if (!allowOrigin(request)) return fail('unsupported', 'Forbidden origin', 403);
        let params;
        try {
            const body = await request.text();
            if (body.length > 6200) return fail('invalid-response', 'Request too large', 413);
            params = bodianReadParams(operation, JSON.parse(body));
        } catch { return fail('invalid-response', 'Invalid parameters', 400); }
        if (!params) return fail('invalid-response', 'Invalid parameters', 400);
        try {
            if (authOperations.has(operation)) {
                const auth = createBodianAuth({ createApi: await getFactory() });
                const { result, cookies } = await auth(operation, params, request, secret);
                return reply(result.ok && operation === 'login_status' ? { ...result, data: rewriteBodianCovers(result.data, secret) } : result, 200, cookies);
            }
            const account = readBodianAccount(request, secret);
            if (!account && (library.has(operation) || recommendations.has(operation) || (playlist.has(operation) && params.source === 5))) {
                return fail('auth-required', 'Bodian sign-in is required', 401);
            }
            const sessions = account ? bodianSessions(account.session) : null;
            const api = account ? (await getFactory())({ deviceId: account.deviceId, sessions }) : await getApi();
            const result = await api.request(operation, params);
            const cookies = account && !sessions.get() ? [bodianCookie(ACCOUNT_COOKIE)] : [];
            if (result.ok && operation === 'audio') {
                const { url: rawUrl, quality, fetchedAt, preview } = result.data;
                const media = bodianAudioRoute(rawUrl, secret);
                if (!media) return fail('not-playable', 'Bodian audio host or deployment is not enabled', 422);
                return reply({ ok: true, data: { url: media, quality, fetchedAt, ...(preview ? { preview } : {}) } });
            }
            return reply(result.ok && operation !== 'lyrics' ? { ...result, data: rewriteBodianCovers(result.data, secret) } : result, 200, cookies);
        } catch { return fail('network', 'Bodian request failed', 502); }
    };
}

const loadFactory = async () => (await import('bodian-music-api')).createBodianApi;
let anonymous;
export const handleBodianRequest = createBodianReadHandler(async () => {
    anonymous ??= import('bodian-music-api').then(({ createBodianApi }) => createBodianApi({
        deviceId: randomBytes(16).toString('hex'),
    })).catch(error => { anonymous = undefined; throw error; });
    return anonymous;
});

// Use a framework entry so the gateway retains every Set-Cookie header during sign-in and logout.
export function createBodianApp({ env = process.env, handler = handleBodianRequest } = {}) {
    return createBodianHttpApp(handler, env);
}
export default createBodianApp();
