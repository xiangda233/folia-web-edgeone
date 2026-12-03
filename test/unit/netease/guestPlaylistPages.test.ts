import { describe, expect, it, vi } from 'vitest';
import { createNeteaseGuest } from '../../../cloud-functions/_shared/neteaseGuest.mjs';

// Checks complete, ordered guest pages and reuse of the public playlist snapshot.

const song = (id: number) => ({ id, name: `Song ${id}`, ar: [], al: { id: 1, name: 'Album' }, dt: 1000 });
const fixture = (count = 111) => {
    const tracks = Array.from({ length: count }, (_, index) => song(index + 1));
    const detail = { status: 200, body: { code: 200, playlist: { trackCount: count, trackIds: tracks.map(({ id }) => ({ id })), tracks } } };
    const api = {
        playlist_detail: vi.fn(async () => detail),
        playlist_track_all: vi.fn(async () => ({ status: 200, body: { code: 200, songs: tracks.slice(0, 99) } })),
        song_detail: vi.fn(async ({ ids }: { ids: string }) => ({ status: 200, body: { code: 200, songs: ids.split(',').map(id => song(Number(id))) } })),
        lyric_new: vi.fn(async () => ({ status: 200, body: { code: 200 } })),
    };
    return { tracks, detail, api };
};

describe('guest playlist pages', () => {
    it('loads 111 songs with one upstream detail request and no repeated song lookups', async () => {
        const { api, tracks } = fixture();
        const handle = createNeteaseGuest({ api, playlistIds: ['123'] });
        await handle('playlist/detail', { id: '123' });
        const first = await handle('playlist/track/all', { id: '123', limit: '100', offset: '0' });
        const last = await handle('playlist/track/all', { id: '123', limit: '100', offset: '100' });
        expect(first?.body).toMatchObject({ songs: tracks.slice(0, 100), total: 111, hasMore: true, nextOffset: 100 });
        expect(last?.body).toMatchObject({ songs: tracks.slice(100), total: 111, hasMore: false, nextOffset: 111 });
        await handle('lyric/new', { id: '111' });
        expect(api.playlist_detail).toHaveBeenCalledTimes(1);
        expect(api.playlist_track_all).not.toHaveBeenCalled();
        expect(api.song_detail).not.toHaveBeenCalled();
    });

    it('fills a missing song by ID and preserves order', async () => {
        const { api, detail } = fixture();
        detail.body.playlist.tracks = detail.body.playlist.tracks.filter(track => track.id !== 42);
        const handle = createNeteaseGuest({ api, playlistIds: ['123'] });
        const result = await handle('playlist/track/all', { id: '123', limit: '100' });
        expect(result?.body.songs).toHaveLength(100);
        expect(result?.body.songs[41].id).toBe(42);
        expect(api.song_detail).toHaveBeenCalledWith({ ids: '42', cookie: {}, timeout: 10000 });
    });

    it('retries just a missing ID once and rejects a continuing incomplete page', async () => {
        const { api, detail } = fixture();
        detail.body.playlist.tracks = detail.body.playlist.tracks.filter(track => track.id !== 42);
        api.song_detail.mockResolvedValue({ status: 200, body: { code: 200, songs: [] } });
        const handle = createNeteaseGuest({ api, playlistIds: ['123'] });
        await expect(handle('playlist/track/all', { id: '123', limit: '100' })).rejects.toMatchObject({
            stage: 'guest-playlist-tracks', reason: 'incomplete-page',
        });
        expect(api.song_detail).toHaveBeenCalledTimes(2);
    });

    it('coalesces concurrent detail and page reads, then refreshes after 30 seconds', async () => {
        const { api } = fixture();
        let time = 0;
        const handle = createNeteaseGuest({ api, playlistIds: ['123'], now: () => time });
        await Promise.all([handle('playlist/detail', { id: '123' }), handle('playlist/track/all', { id: '123' })]);
        expect(api.playlist_detail).toHaveBeenCalledTimes(1);
        time = 30000;
        await handle('playlist/detail', { id: '123' });
        expect(api.playlist_detail).toHaveBeenCalledTimes(2);
    });

    it('rejects incomplete identifiers and retries the next read without caching failure', async () => {
        const { api, detail } = fixture();
        api.playlist_detail.mockResolvedValueOnce({ ...detail, body: { ...detail.body, playlist: { ...detail.body.playlist, trackIds: [{ id: 1 }] } } });
        const handle = createNeteaseGuest({ api, playlistIds: ['123'] });
        await expect(handle('playlist/detail', { id: '123' })).rejects.toMatchObject({ reason: 'incomplete-playlist' });
        await expect(handle('playlist/detail', { id: '123' })).resolves.toMatchObject({ status: 200 });
        expect(api.playlist_detail).toHaveBeenCalledTimes(2);
    });

    it('checks playlist and pagination boundaries before upstream access', async () => {
        const { api } = fixture();
        const handle = createNeteaseGuest({ api, playlistIds: ['123'] });
        expect((await handle('playlist/track/all', { id: '999' }))?.status).toBe(403);
        expect((await handle('playlist/track/all', { id: '123', limit: '501' }))?.status).toBe(400);
        expect(api.playlist_detail).not.toHaveBeenCalled();
    });

    it('expires membership with the shared snapshot instead of extending its lifetime', async () => {
        const { api } = fixture(1);
        let time = 0;
        const handle = createNeteaseGuest({ api, playlistIds: ['123'], now: () => time });
        await handle('playlist/detail', { id: '123' });
        time = 29000;
        await handle('lyric/new', { id: '1' });
        time = 30000;
        api.playlist_detail.mockResolvedValueOnce({ status: 200, body: { code: 200, playlist: { trackCount: 0, trackIds: [], tracks: [] } } });
        expect((await handle('lyric/new', { id: '1' }))?.status).toBe(403);
        expect(api.playlist_detail).toHaveBeenCalledTimes(2);
    });
});
