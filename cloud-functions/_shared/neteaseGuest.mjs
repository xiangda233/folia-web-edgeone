import { parseServerAudioCookie, projectServerAudio } from './neteaseServerAudio.mjs';

// Public, read-only NetEase audio. No caller credentials or unlocking options reach the native API.
export class NeteaseGuestError extends Error {
    constructor(stage, cause, reason = 'upstream-request') {
        super(stage, { cause });
        this.stage = stage;
        this.reason = reason;
        const status = cause?.status ?? cause?.response?.status;
        const code = cause?.body?.code;
        this.upstreamStatus = typeof status === 'number' && Number.isFinite(status) ? status : null;
        this.upstreamCode = typeof code === 'number' && Number.isFinite(code) ? code : null;
    }
}

/**
 * @param {{ api: any, playlistIds: string[], prepareAudio?: () => Promise<string>, requestServerAudio?: (name: string, options: any) => Promise<any>, realIP?: string, now?: () => number }} options
 * realIP is a server-owned egress hint: upstream licensing answers differ by client region, so audio
 * requests from overseas hosts are attributed to the configured mainland address.
 */
export function createNeteaseGuest({ api, playlistIds, prepareAudio, requestServerAudio, realIP, now = Date.now }) {
    const allowedLists = new Set(playlistIds);
    let cached;
    let pending;
    const snapshot = async () => {
        if (cached && now() - cached.at < 30000) return cached.ids;
        if (!pending) pending = (async () => {
            const ids = new Set();
            for (const id of allowedLists) {
                const result = await api.playlist_detail({ id, n: 100000, cookie: {}, timeout: 10000 });
                const list = result?.body?.playlist;
                if (result?.body?.code !== 200 || !Array.isArray(list?.trackIds)) {
                    throw new NeteaseGuestError('guest-playlist-snapshot', result, 'playlist-unavailable');
                }
                if (typeof list.trackCount === 'number' && list.trackIds.length !== list.trackCount) {
                    throw new NeteaseGuestError('guest-playlist-snapshot', undefined, 'incomplete-playlist');
                }
                for (const item of list.trackIds) {
                    const song = String(item.id);
                    if (!/^\d{1,20}$/.test(song)) {
                        throw new NeteaseGuestError('guest-playlist-snapshot', undefined, 'invalid-song-identifier');
                    }
                    ids.add(song);
                }
            }
            cached = { at: now(), ids };
            return ids;
        })().finally(() => { pending = undefined; });
        return pending;
    };
    // The third argument is provided by the server adapter, never by HTTP parameters.
    return async (route, params, serverAudioCookie = '') => {
        if (route === 'playlist/detail' || route === 'playlist/track/all') {
            if (!allowedLists.has(params.id)) return { status: 403, body: { code: 403, msg: 'Playlist not allowed' } };
            const options = { id: params.id, cookie: {}, timeout: 10000 };
            if (route === 'playlist/detail') return api.playlist_detail(options);
            const offset = Number(params.offset ?? '0');
            const limit = Number(params.limit ?? '100');
            if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 500) return { status: 400, body: { code: 400 } };
            return api.playlist_track_all({ ...options, offset, limit });
        }
        if (!['song/url/v1', 'song/url', 'lyric/new', 'song/chorus'].includes(route)) return null;
        if (!/^\d{1,20}$/.test(params.id || '')) return { status: 400, body: { code: 400 } };
        let allowedSongs;
        try {
            allowedSongs = await snapshot();
        } catch (error) {
            if (error instanceof NeteaseGuestError) throw error;
            throw new NeteaseGuestError('guest-playlist-snapshot', error);
        }
        if (!allowedSongs.has(params.id)) return { status: 403, body: { code: 403, msg: 'Song not allowed' } };
        const options = { id: params.id, level: 'standard', https: true, unblock: false, cookie: {}, timeout: 10000 };
        if (realIP) options.realIP = realIP;
        if (route === 'lyric/new') return api.lyric_new(options);
        if (route === 'song/chorus') return api.song_chorus(options);
        let ownerCookie;
        try { ownerCookie = parseServerAudioCookie(serverAudioCookie); }
        catch { throw new NeteaseGuestError('guest-audio-config', undefined, 'invalid-server-cookie'); }
        if (ownerCookie && !requestServerAudio) throw new NeteaseGuestError('guest-audio-config', undefined, 'missing-audio-transport');
        // The dependency falls back to a process-global device ID unless one is supplied.
        // Use a server-owned ID, never caller cookies, and prepare only for allowed songs.
        if (prepareAudio) {
            try {
                options.cookie = { deviceId: await prepareAudio() };
            } catch (error) {
                throw new NeteaseGuestError('guest-key-init', error);
            }
        }
        if (ownerCookie) options.cookie = { ...ownerCookie, ...options.cookie };
        const requestAudio = async (name, input) => {
            if (!ownerCookie) return api[name](input);
            try { return projectServerAudio(await requestServerAudio(name, { ...input, cookie: { ...input.cookie } })); }
            catch (error) { throw new NeteaseGuestError('guest-server-audio', error); }
        };
        // Some cloud egress paths receive an empty 404 from XEAPI. Ask the regular standard-quality
        // endpoint only for that response; preserve usable previews and explicit upstream denials.
        const answer = await requestAudio('song_url_v1', options);
        const item = answer?.body?.data?.[0];
        if (Number(answer?.status) !== 200 || Number(answer?.body?.code) !== 200
            || Number(item?.code) !== 404 || item?.url) return answer;
        return requestAudio('song_url', {
            id: params.id, br: 128000, https: true, unblock: false,
            cookie: options.cookie, timeout: 10000, ...(realIP ? { realIP } : {}),
        });
    };
}
