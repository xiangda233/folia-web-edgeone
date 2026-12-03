import { describe, it, expect, vi } from 'vitest';
import { createNeteaseGuest, NeteaseGuestError } from '../../../cloud-functions/_shared/neteaseGuest.mjs';
describe('native guest NetEase', () => {
    it('restricts IDs and uses native standard audio without caller credentials', async () => {
        const api = {
            playlist_detail: vi.fn(async () => ({ status: 200, body: { code: 200, playlist: { trackIds: [{ id: 42 }], trackCount: 1 } } })),
            song_url_v1: vi.fn(async () => ({ status: 200, body: { code: 200, data: [{ url: null, code: 404 }] } })),
        };
        const handle = createNeteaseGuest({ api, playlistIds: ['123'] });
        expect((await handle('song/url/v1', { id: '99' }))?.status).toBe(403);
        expect(api.song_url_v1).not.toHaveBeenCalled();
        await handle('song/url/v1', { id: '42', level: 'lossless', cookie: 'fake', unblock: 'true' });
        expect(api.song_url_v1).toHaveBeenCalledWith({ id: '42', level: 'standard', https: true, unblock: false, cookie: {}, timeout: 10000 });
        expect(api.playlist_detail).toHaveBeenCalledTimes(1);
        expect((await handle('playlist/detail', { id: '999' }))?.status).toBe(403);
    });
    it('prepares audio only for an allowlisted song and passes only a server device identity', async () => {
        const preview = { status: 200, body: { code: 200, data: [{ code: 200, url: 'https://example.test/preview', freeTrialInfo: { start: 0, end: 30 } }] } };
        const api = {
            playlist_detail: vi.fn(async () => ({ status: 200, body: { code: 200, playlist: { trackIds: [{ id: 42 }], trackCount: 1 } } })),
            song_url_v1: vi.fn(async () => preview),
            lyric_new: vi.fn(async () => ({ status: 200, body: { code: 200 } })),
        };
        const prepareAudio = vi.fn(async () => 'server-device');
        const handle = createNeteaseGuest({ api, playlistIds: ['123'], prepareAudio });
        expect((await handle('song/url/v1', { id: '99' }))?.status).toBe(403);
        await handle('lyric/new', { id: '42' });
        expect(prepareAudio).not.toHaveBeenCalled();
        const response = await handle('song/url/v1', { id: '42', cookie: { MUSIC_U: 'test', deviceId: 'caller-device' } });
        expect(api.song_url_v1).toHaveBeenCalledWith({ id: '42', level: 'standard', https: true, unblock: false, cookie: { deviceId: 'server-device' }, timeout: 10000 });
        expect(response).toBe(preview);
    });

    it('distinguishes an incomplete playlist from a failed audio key', async () => {
        const playlist_detail = vi.fn(async () => ({ status: 200, body: { code: 200, playlist: { trackIds: [{ id: 42 }], trackCount: 2 } } }));
        const song_url_v1 = vi.fn();
        const prepareAudio = vi.fn(async () => { throw new Error('unavailable'); });
        const api = { playlist_detail, song_url_v1 };
        const handle = createNeteaseGuest({ api, playlistIds: ['123'], prepareAudio });
        const request = () => handle('song/url/v1', { id: '42' });
        await expect(request()).rejects.toBeInstanceOf(NeteaseGuestError);
        await expect(request()).rejects.toMatchObject({ stage: 'guest-playlist-snapshot' });
        expect(prepareAudio).not.toHaveBeenCalled();
        playlist_detail.mockResolvedValueOnce({ status: 200, body: { code: 200, playlist: { trackIds: [{ id: 42 }], trackCount: 1 } } });
        await expect(request()).rejects.toMatchObject({ stage: 'guest-key-init' });
        expect(song_url_v1).not.toHaveBeenCalled();
    });
});
