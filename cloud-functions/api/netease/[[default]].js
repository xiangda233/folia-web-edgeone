import { createNeteaseGuest, NeteaseGuestError } from '../../_shared/neteaseGuest.mjs';
import guestConfig from '../../_shared/neteaseGuestConfig.mjs';
import { allowOrigin } from '../../_shared/originGuard.mjs';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

// Route allowlist derived from the pinned Folia provider and raw endpoint contract.
const routes = new Set('register/anonimous login/qr/key login/qr/create login/qr/check login/status logout user/account user/detail user/playlist playlist/track/all playlist/detail playlist/tracks playlist/create playlist/delete playlist/subscribe playlist/detail/dynamic song/detail song/url/v1 song/url song/copyright/rcmd song/chorus lyric lyric/new cloud/lyric/get cloudsearch search like likelist scrobble/v1 scrobble user/record user/cloud user/cloud/detail album album/sub album/sublist album/new album/detail/dynamic artist/detail artist/album artist/top/song artist/songs personal_fm personal/fm/mode fm_trash recommend/songs recommend/songs/dislike history/recommend/songs history/recommend/songs/detail recommend/category/configs recommend/category/songs recommend/category/set personalized homepage/block/page recommend/resource toplist top/song top/playlist simi/song listen/data/total listen/data/realtime/report listen/data/report listen/data/today/song listen/data/song/play/rank listen/data/year/report summary/annual record/recent/song recent/listen/list user/subcount user/level user/follows user/followeds song/like/check song/wiki/summary comment/music comment/hot artist/desc toplist/detail playlist/name/update playlist/desc/update playlist/tags/update artist/sub follow daily_signin'.split(' '));
const reserved = /^(cookie|proxy|realip|ip|randomcnip|url|baseurl|domain|headers|request|crypto|e_r|ua|checktoken|timeout|unblock|__proto__|constructor|prototype)$/i;
const require = createRequire(import.meta.url);
const pkg = '@neteasecloudmusicapienhanced/api';
// Audio licensing answers differ by client region: host the upstream call as a mainland client so
// catalogue playback stays available from overseas cloud regions. Server-owned, never caller input.
const realIP = /^(\d{1,3}\.){3}\d{1,3}$/.test(process.env.NETEASE_REAL_IP || '') ? process.env.NETEASE_REAL_IP : '116.25.146.177';
const keyPath = join(tmpdir(), 'xeapi_public_key');
let keyPending;
let guestHandler;
let guestDeviceId;
process.env.ENABLE_GENERAL_UNBLOCK = 'false';
const json = (body, status = 200) => Response.json(body, { status, headers: {
    'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
} });
function usableKey() {
    try { return Boolean(JSON.parse(readFileSync(keyPath, 'utf8')).sk); } catch { return false; }
}
async function ensureKey(api, deviceId) {
    if (usableKey()) return;
    if (!keyPending) {
        keyPending = (async () => {
            const result = await api.register_xeapikey({ deviceId });
            if (!result?.body?.sk) throw new Error('Key unavailable');
            writeFileSync(keyPath, JSON.stringify(result.body), { mode: 0o600 });
        })().finally(() => { keyPending = undefined; });
    }
    await keyPending;
}
function parseCookie(value) {
    const cookie = {};
    for (const entry of value.split(';')) {
        const i = entry.indexOf('=');
        const name = entry.slice(0, i).trim();
        if (i > 0 && /^[a-zA-Z0-9_.-]+$/.test(name) && !['__proto__', 'constructor', 'prototype'].includes(name)
            && !/^(path|domain|expires|max-age|samesite)$/i.test(name)) cookie[name] = entry.slice(i + 1).trim();
    }
    return cookie;
}
export async function onRequest({ request, env }) {
    const url = new URL(request.url);
    const prefix = '/api/netease/';
    if (!url.pathname.startsWith(prefix)) return json({ code: 404, msg: 'Not Found', data: null }, 404);
    const route = url.pathname.slice(prefix.length);
    if (!route) return json({ code: 200, service: 'NetEase API', stage: 'edgeone-netease-v1' });
    if (!routes.has(route)) return json({ code: 404, msg: 'Not Found', data: null }, 404);
    if (!['GET', 'POST'].includes(request.method)) return json({ code: 405, msg: 'Method not allowed' }, 405);
    const credential = request.headers.get('X-Folia-Music-Cookie') || '';
    const publicRead = request.method === 'GET' && !credential && !url.searchParams.has('cookie')
        && ['cloudsearch', 'search', 'lyric', 'lyric/new', 'song/detail'].includes(route);
    if (!allowOrigin(request, publicRead)) return json({ code: 403, msg: 'Forbidden origin' }, 403);
    if (url.searchParams.has('cookie') || (request.method === 'GET' && (credential || route.startsWith('login/') || !['cloudsearch', 'search', 'lyric', 'lyric/new', 'song/detail', 'register/anonimous'].includes(route)))) {
        return json({ code: 400, msg: 'Use POST and credential header' }, 400);
    }
    try {
        const params = Object.create(null);
        let entries = [...url.searchParams];
        if (request.method === 'POST') {
            const raw = await request.text();
            if (raw.length > 65536 || credential.length > 16384) return json({ code: 413, msg: 'Request too large' }, 413);
            let body;
            try { body = JSON.parse(raw); } catch { return json({ code: 400, msg: 'Invalid JSON' }, 400); }
            if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ code: 400, msg: 'Invalid parameters' }, 400);
            entries = entries.concat(Object.entries(body));
        }
        for (const [name, value] of entries) {
            if (reserved.test(name)) continue;
            if (typeof value !== 'string') return json({ code: 400, msg: 'Invalid parameter type' }, 400);
            if (['id', 'uid', 'year'].includes(name) && ['album', 'artist/album', 'user/detail', 'user/follows', 'user/followeds', 'summary/annual', 'comment/music', 'comment/hot', 'follow'].includes(route) && !/^\d{1,20}$/.test(value)) return json({ code: 400, msg: 'Invalid identifier' }, 400);
            params[name] = value;
        }
        let cookie;
        try { cookie = parseCookie(decodeURIComponent(credential)); } catch { return json({ code: 400, msg: 'Invalid credential encoding' }, 400); }
        cookie.deviceId ||= randomBytes(20).toString('hex').toUpperCase();
        params.cookie = cookie;
        params.timeout = 12000;
        const loaded = await import('@neteasecloudmusicapienhanced/api');
        const api = loaded.default ?? loaded;
        // A supplied MUSIC_U is not authentication: verify it upstream before granting an unrestricted
        // catalog/audio request. Anonymous callers always use the public playlist boundary.
        const restricted = ['playlist/detail', 'playlist/track/all', 'song/url/v1', 'song/url', 'lyric/new', 'song/chorus'].includes(route);
        let accountVerified = false;
        if (restricted && cookie.MUSIC_U) {
            try {
                // Verify with an isolated request closure, not the native guest singleton.
                const requestPath = require.resolve(pkg + '/util/request.js');
                delete require.cache[requestPath];
                const accountRequest = require(requestPath);
                const accountModule = require(pkg + '/module/user_account.js');
                const result = await accountModule({ cookie, timeout: 12000 }, async (uri, data, options = {}) => {
                    if (options.crypto === 'xeapi') await ensureKey(api, cookie.deviceId);
                    return accountRequest(uri, data, { ...options, timeout: 12000, randomCNIP: false, realIP, ip: '' });
                });
                accountVerified = Number(result?.body?.code) === 200 && Boolean(result?.body?.profile?.userId);
            } catch { /* Fail closed. */ }
            if (!accountVerified) return json({ code: 401, msg: 'NetEase account verification failed' }, 401);
        }
        if (restricted && !accountVerified) {
            guestHandler ??= createNeteaseGuest({
                api,
                playlistIds: guestConfig,
                realIP,
                prepareAudio: async () => {
                    guestDeviceId ||= randomBytes(20).toString('hex').toUpperCase();
                    await ensureKey(api, guestDeviceId);
                    return guestDeviceId;
                },
                requestServerAudio: async (name, options) => {
                    // Keep the owner's account out of the SDK's shared anonymous request closure.
                    if (!['song_url_v1', 'song_url'].includes(name)) throw new Error('Invalid audio operation');
                    const requestPath = require.resolve(pkg + '/util/request.js');
                    delete require.cache[requestPath];
                    const audioRequest = require(requestPath);
                    const audioModule = require(pkg + '/module/' + name + '.js');
                    return audioModule(options, async (uri, data, upstream = {}) => {
                        if (upstream.crypto === 'xeapi') await ensureKey(api, options.cookie.deviceId);
                        return audioRequest(uri, data, { ...upstream, timeout: 10000, randomCNIP: false, realIP, ip: '' });
                    });
                },
            });
            let result;
            try {
                result = await guestHandler(route, params, env?.NETEASE_SERVER_COOKIE ?? process.env.NETEASE_SERVER_COOKIE ?? '');
            } catch (error) {
                // Do not log raw upstream errors or credentials.
                const stage = error instanceof NeteaseGuestError ? error.stage
                    : error instanceof Error && error.message === 'xeapi public key is missing' ? 'guest-key-missing'
                    : 'guest-native-request';
                const diagnostic = error instanceof NeteaseGuestError ? {
                    reason: error.reason,
                    upstreamStatus: error.upstreamStatus,
                    upstreamCode: error.upstreamCode,
                } : {};
                console.warn('[NetEase guest]', JSON.stringify({ stage, ...diagnostic }));
                return json({ code: 502, msg: 'NetEase guest request failed', stage, ...diagnostic }, 502);
            }
            if (!result?.body || typeof result.body !== 'object') return json({ code: 502, msg: 'Invalid upstream response' }, 502);
            const safe = { ...result.body };
            delete safe.cookie;
            if (Array.isArray(safe.data)) safe.data = safe.data.map(item => {
                if (!item || typeof item !== 'object') return item;
                const copy = { ...item }; delete copy.cookie; return copy;
            });
            if (route === 'song/url/v1' || route === 'song/url') {
                const item = safe.data?.[0];
                console.info('[NetEase guest audio]', JSON.stringify({ code: safe.code, itemCode: item?.code, hasUrl: Boolean(item?.url), preview: Boolean(item?.freeTrialInfo) }));
            }
            const status = Number(result.status);
            return json(safe, Number.isInteger(status) && status >= 200 && status <= 499 && ![204, 205, 304].includes(status) ? status : 502);
        }
        const name = route.replaceAll('/', '_');
        if (!Object.hasOwn(api, name) || typeof api[name] !== 'function') return json({ code: 404, msg: 'Not Found', data: null }, 404);
        // Each invocation gets a fresh request closure, avoiding shared upstream account-derived XEAPI session state.
        const requestPath = require.resolve(pkg + '/util/request.js');
        delete require.cache[requestPath];
        const upstreamRequest = require(requestPath);
        const module = require(pkg + '/module/' + name + '.js');
        const call = async (uri, data, options = {}) => {
            if (options.crypto === 'xeapi') await ensureKey(api, cookie.deviceId);
            return upstreamRequest(uri, data, { ...options, timeout: 12000, randomCNIP: false, realIP, ip: '' });
        };
        let answer;
        try {
            if (route === 'login/qr/check') {
                const result = await call('/api/login/qrcode/client/login', { key: params.key, type: 3 }, require(pkg + '/util/option.js')(params));
                answer = { status: 200, body: { ...result.body, ...(Number(result.body?.code) === 803 ? { cookie: result.cookie.join(';') } : {}) } };
            } else {
                answer = await module(params, call);
            }
        } catch (error) {
            if (!error || !Object.hasOwn(error, 'body')) return json({ code: 502, msg: 'NetEase upstream request failed' }, 502);
            answer = error;
        }
        const body = answer?.body;
        if (!body || typeof body !== 'object' || Buffer.isBuffer(body)) return json({ code: 502, msg: 'Invalid upstream response' }, 502);
        const status = Number(answer.status);
        if (status >= 500) return json({ code: status, msg: 'NetEase upstream request failed' }, 502);
        // Log only status facts for audio diagnostics, never credentials or signed media URLs.
        if (route === 'song/url/v1' || route === 'song/url') {
            const item = Array.isArray(body.data) ? body.data[0] : undefined;
            const numeric = value => typeof value === 'number' && Number.isFinite(value) ? value : null;
            console.info('[NetEase audio diagnostic]', JSON.stringify({
                endpoint: route, httpStatus: numeric(status), responseCode: numeric(body.code),
                itemCode: numeric(item?.code), fee: numeric(item?.fee),
                hasUrl: typeof item?.url === 'string' && item.url.length > 0,
                preview: Boolean(item?.freeTrialInfo && typeof item.freeTrialInfo === 'object'),
                anonymousSessionPresent: Boolean(cookie.MUSIC_A),
                accountSessionPresent: Boolean(cookie.MUSIC_U),
                bitrate: route === 'song/url' ? numeric(Number(params.br)) : null,
                quality: ['standard', 'exhigh', 'lossless', 'hires', 'jyeffect', 'vivid', 'jymaster', 'sky'].includes(params.level) ? params.level : 'other',
            }));
        }
        const safe = { ...body };
        if (route !== 'register/anonimous' && !(route === 'login/qr/check' && Number(body.code) === 803)) delete safe.cookie;
        return json(safe, Number.isInteger(status) && status >= 200 && status <= 499 && ![204, 205, 304].includes(status) ? status : 200);
    } catch {
        return json({ code: 502, msg: 'NetEase adapter failed' }, 502);
    }
}
