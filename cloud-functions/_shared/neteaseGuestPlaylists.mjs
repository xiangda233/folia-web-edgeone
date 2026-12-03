// Shares complete public playlist snapshots across metadata, pages and membership checks.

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

export function createGuestPlaylistReader(api, now) {
    const cache = new Map();
    const pending = new Map();
    const read = async id => {
        const cached = cache.get(id);
        if (cached && now() - cached.at < 30000) return cached.result;
        if (!pending.has(id)) pending.set(id, (async () => {
            const result = await api.playlist_detail({ id, n: 100000, cookie: {}, timeout: 10000 });
            const list = result?.body?.playlist;
            if (result?.body?.code !== 200 || !Array.isArray(list?.trackIds)) {
                throw new NeteaseGuestError('guest-playlist-snapshot', result, 'playlist-unavailable');
            }
            if (typeof list.trackCount === 'number' && list.trackIds.length !== list.trackCount) {
                throw new NeteaseGuestError('guest-playlist-snapshot', undefined, 'incomplete-playlist');
            }
            if (list.trackIds.some(item => !/^\d{1,20}$/.test(String(item?.id)))) {
                throw new NeteaseGuestError('guest-playlist-snapshot', undefined, 'invalid-song-identifier');
            }
            cache.set(id, { at: now(), result });
            return result;
        })().finally(() => { pending.delete(id); }));
        return pending.get(id);
    };

    // Use the requested ID slice as the page boundary; missing song records never end pagination.
    const page = async (id, limit, offset) => {
        const result = await read(id);
        const list = result.body.playlist;
        const ids = list.trackIds.slice(offset, offset + limit).map(item => String(item.id));
        const songs = new Map((list.tracks || []).map(song => [String(song.id), song]));
        const privileges = new Map((result.body.privileges || []).map(item => [String(item.id), item]));
        for (let attempt = 0; attempt < 2; attempt++) {
            const missing = ids.filter(id => !songs.has(id));
            if (!missing.length) break;
            const detail = await api.song_detail({ ids: missing.join(','), cookie: {}, timeout: 10000 });
            if (detail?.body?.code !== 200 || !Array.isArray(detail.body.songs)) {
                throw new NeteaseGuestError('guest-playlist-tracks', detail, 'songs-unavailable');
            }
            for (const song of detail.body.songs) songs.set(String(song.id), song);
            for (const item of detail.body.privileges || []) privileges.set(String(item.id), item);
        }
        if (ids.some(id => !songs.has(id))) {
            throw new NeteaseGuestError('guest-playlist-tracks', undefined, 'incomplete-page');
        }
        const total = list.trackIds.length;
        const nextOffset = Math.min(offset + limit, total);
        return { status: 200, body: {
            code: 200, songs: ids.map(id => songs.get(id)),
            privileges: ids.map(id => privileges.get(id)).filter(Boolean),
            total, hasMore: nextOffset < total, nextOffset,
        } };
    };
    return { read, page };
}
