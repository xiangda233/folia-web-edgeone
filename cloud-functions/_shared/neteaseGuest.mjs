import { parseServerAudioCookie, projectServerAudio } from './neteaseServerAudio.mjs';
import { createGuestPlaylistReader, NeteaseGuestError } from './neteaseGuestPlaylists.mjs';

// Public, read-only NetEase audio. No caller credentials or unlocking options reach the native API.
export { NeteaseGuestError };

const AUDIO_LEVELS = ['jymaster', 'hires', 'lossless', 'exhigh', 'standard'];
const isEmptyAudio404 = answer => Number(answer?.status) === 200 && Number(answer?.body?.code) === 200
    && Number(answer?.body?.data?.[0]?.code) === 404 && !answer?.body?.data?.[0]?.url;

/**
 * @param {{ api: any, playlistIds: string[], prepareAudio?: () => Promise<string>, requestServerAudio?: (name: string, options: any) => Promise<any>, realIP?: string, now?: () => number }} options
 * realIP is a server-owned egress hint: upstream licensing answers differ by client region, so audio
 * requests from overseas hosts are attributed to the configured mainland address.
 */
export function createNeteaseGuest({ api, playlistIds, prepareAudio, requestServerAudio, realIP, now = Date.now }) {
    const allowedLists = new Set(playlistIds);
    const playlists = createGuestPlaylistReader(api, now);
    const snapshot = async () => {
        const ids = new Set();
        for (const id of allowedLists) {
            const result = await playlists.read(id);
            for (const item of result.body.playlist.trackIds) ids.add(String(item.id));
        }
        return ids;
    };
    // The third argument is provided by the server adapter, never by HTTP parameters.
    return async (route, params, serverAudioCookie = '') => {
        if (route === 'playlist/detail' || route === 'playlist/track/all') {
            if (!allowedLists.has(params.id)) return { status: 403, body: { code: 403, msg: 'Playlist not allowed' } };
            if (route === 'playlist/detail') return playlists.read(params.id);
            const offset = Number(params.offset ?? '0');
            const limit = Number(params.limit ?? '100');
            if (!Number.isSafeInteger(offset) || offset < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 500) return { status: 400, body: { code: 400 } };
            return playlists.page(params.id, limit, offset);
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
        const requestAudio = async (name, input) => {
            if (!ownerCookie) return api[name](input);
            try {
                return projectServerAudio(await requestServerAudio(name, { ...input, cookie: { ...ownerCookie, ...input.cookie } }));
            } catch (error) { throw new NeteaseGuestError('guest-server-audio', error); }
        };
        // Every level for the allowlisted playlist uses the same isolated
        // server audio transport when configured. Never pass it to the public SDK closure.
        const requested = route === 'song/url/v1' ? AUDIO_LEVELS.indexOf(params.level) : -1;
        const levels = AUDIO_LEVELS.slice(requested < 0 ? -1 : requested);
        for (const level of levels) {
            const answer = await requestAudio('song_url_v1', { ...options, level });
            // Do not retry a playable preview, an explicit refusal, or a
            // transport/rate-limit failure as though the quality alone failed.
            if (!isEmptyAudio404(answer)) return answer;
        }
        // Some cloud egress paths receive an empty 404 from XEAPI even for
        // standard quality. Preserve the existing authorized legacy fallback.
        return requestAudio('song_url', {
            id: params.id, br: 128000, https: true, unblock: false,
            cookie: options.cookie, timeout: 10000, ...(realIP ? { realIP } : {}),
        });
    };
}
