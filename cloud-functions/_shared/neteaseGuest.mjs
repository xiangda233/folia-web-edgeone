// Public, read-only NetEase audio. No caller credentials or unlocking options reach the native API.
export class NeteaseGuestError extends Error {
    constructor(stage, cause) {
        super(stage, { cause });
        this.stage = stage;
    }
}

export function createNeteaseGuest({ api, playlistIds, prepareAudio, now = Date.now }) {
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
                if (result?.body?.code !== 200 || !Array.isArray(list?.trackIds)) throw new Error('Playlist unavailable');
                if (typeof list.trackCount === 'number' && list.trackIds.length !== list.trackCount) throw new Error('Incomplete playlist');
                for (const item of list.trackIds) {
                    const song = String(item.id);
                    if (!/^\d{1,20}$/.test(song)) throw new Error('Invalid song identifier');
                    ids.add(song);
                }
            }
            cached = { at: now(), ids };
            return ids;
        })().finally(() => { pending = undefined; });
        return pending;
    };
    return async (route, params) => {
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
            throw new NeteaseGuestError('guest-playlist-snapshot', error);
        }
        if (!allowedSongs.has(params.id)) return { status: 403, body: { code: 403, msg: 'Song not allowed' } };
        const options = { id: params.id, level: 'standard', https: true, unblock: false, cookie: {}, timeout: 10000 };
        if (route === 'lyric/new') return api.lyric_new(options);
        if (route === 'song/chorus') return api.song_chorus(options);
        // The dependency falls back to a process-global device ID unless one is supplied.
        // Use a server-owned ID, never caller cookies, and prepare only for allowed songs.
        if (prepareAudio) {
            try {
                options.cookie = { deviceId: await prepareAudio() };
            } catch (error) {
                throw new NeteaseGuestError('guest-key-init', error);
            }
        }
        // No arbitrary caller parameters or unlocking options.
        return api.song_url_v1(options);
    };
}
