import { describe, it, expect, vi } from 'vitest';
import { createNeteaseGuest, NeteaseGuestError } from '../../../cloud-functions/_shared/neteaseGuest.mjs';
describe('native guest NetEase', () => {
    it('restricts IDs and uses native standard audio without caller credentials', async () => {
        const api = {
            playlist_detail: vi.fn(async () => ({ status: 200, body: { code: 200, playlist: { trackIds: [{ id: 42 }], trackCount: 1 } } })),
            song_url_v1: vi.fn(async () => ({ status: 200, body: { code: 200, data: [{ url: null, code: 404 }] } })),
            song_url: vi.fn(async () => ({ status: 200, body: { code: 200, data: [{ url: null, code: 404 }] } })),
        };
        const handle = createNeteaseGuest({ api, playlistIds: ['123'] });
        expect((await handle('song/url/v1', { id: '99' }))?.status).toBe(403);
        expect(api.song_url_v1).not.toHaveBeenCalled();
        await handle('song/url/v1', { id: '42', level: 'unsupported', cookie: 'fake', unblock: 'true' });
        expect(api.song_url_v1).toHaveBeenCalledWith({ id: '42', level: 'standard', https: true, unblock: false, cookie: {}, timeout: 10000 });
        expect(api.song_url).toHaveBeenCalledWith({ id: '42', br: 128000, https: true, unblock: false, cookie: {}, timeout: 10000 });
        expect(api.playlist_detail).toHaveBeenCalledTimes(1);
        expect((await handle('playlist/detail', { id: '999' }))?.status).toBe(403);
    });
    it('descends from the chosen level only across empty audio responses and stops at the first URL', async () => {
        const empty = { status: 200, body: { code: 200, data: [{ code: 404, url: null }] } };
        const playable = { status: 200, body: { code: 200, data: [{ code: 200, url: 'https://example.test/audio', level: 'lossless' }] } };
        const api = {
            playlist_detail: vi.fn(async () => ({ status: 200, body: { code: 200, playlist: { trackIds: [{ id: 42 }] } } })),
            song_url_v1: vi.fn(async (_options: { level: string }): Promise<{ status: number; body: { code: number; data: Array<{ code: number; url: string | null; level?: string }> } }> => playable).mockResolvedValueOnce(empty),
            song_url: vi.fn(),
        };
        const handle = createNeteaseGuest({ api, playlistIds: ['123'] });
        await expect(handle('song/url/v1', { id: '42', level: 'hires', unblock: 'true' })).resolves.toBe(playable);
        expect(api.song_url_v1.mock.calls).toEqual([
            [expect.objectContaining({ level: 'hires', cookie: {}, unblock: false })],
            [expect.objectContaining({ level: 'lossless', cookie: {}, unblock: false })],
        ]);
        expect(api.song_url).not.toHaveBeenCalled();
    });

    it('honors a lower choice and never retries an explicit refusal', async () => {
        const denial = { status: 200, body: { code: 200, data: [{ code: 403, url: null }] } };
        const api = {
            playlist_detail: vi.fn(async () => ({ status: 200, body: { code: 200, playlist: { trackIds: [{ id: 42 }] } } })),
            song_url_v1: vi.fn(async () => denial),
            song_url: vi.fn(),
        };
        const handle = createNeteaseGuest({ api, playlistIds: ['123'] });
        await expect(handle('song/url/v1', { id: '42', level: 'exhigh' })).resolves.toBe(denial);
        expect(api.song_url_v1).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ level: 'exhigh' }));
        expect(api.song_url).not.toHaveBeenCalled();
    });

    it('prepares audio only for an allowlisted song and passes only a server device identity', async () => {
        const preview = { status: 200, body: { code: 200, data: [{ code: 200, url: 'https://example.test/preview', freeTrialInfo: { start: 0, end: 30 } }] } };
        const api = {
            playlist_detail: vi.fn(async () => ({ status: 200, body: { code: 200, playlist: { trackIds: [{ id: 42 }], trackCount: 1 } } })),
            song_url_v1: vi.fn(async () => preview),
            song_url: vi.fn(),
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
        expect(api.song_url).not.toHaveBeenCalled();
    });

    it('distinguishes an incomplete playlist from a failed audio key', async () => {
        const playlist_detail = vi.fn(async () => ({ status: 200, body: { code: 200, playlist: { trackIds: [{ id: 42 }], trackCount: 2 } } }));
        const song_url_v1 = vi.fn();
        const prepareAudio = vi.fn(async () => { throw new Error('unavailable'); });
        const api = { playlist_detail, song_url_v1 };
        const handle = createNeteaseGuest({ api, playlistIds: ['123'], prepareAudio });
        const request = () => handle('song/url/v1', { id: '42' });
        await expect(request()).rejects.toBeInstanceOf(NeteaseGuestError);
        await expect(request()).rejects.toMatchObject({ stage: 'guest-playlist-snapshot', reason: 'incomplete-playlist' });
        expect(prepareAudio).not.toHaveBeenCalled();
        playlist_detail.mockResolvedValueOnce({ status: 200, body: { code: 200, playlist: { trackIds: [{ id: 42 }], trackCount: 1 } } });
        await expect(request()).rejects.toMatchObject({ stage: 'guest-key-init' });
        expect(song_url_v1).not.toHaveBeenCalled();
    });

    it('uses the regular endpoint for an empty XEAPI 404 with only server-owned parameters', async () => {
        const legacy = { status: 200, body: { code: 200, data: [{ code: 200, url: 'https://example.test/audio' }] } };
        const api = {
            playlist_detail: vi.fn(async () => ({ status: 200, body: { code: 200, playlist: { trackIds: [{ id: 42 }], trackCount: 1 } } })),
            song_url_v1: vi.fn(async () => ({ status: 200, body: { code: 200, data: [{ code: 404, url: null }] } })),
            song_url: vi.fn(async () => legacy),
        };
        const handle = createNeteaseGuest({ api, playlistIds: ['123'], prepareAudio: async () => 'server-device' });
        expect(await handle('song/url/v1', { id: '42', br: '999000', cookie: { MUSIC_U: 'caller' }, proxy: 'caller' })).toBe(legacy);
        expect(api.song_url).toHaveBeenCalledWith({
            id: '42', br: 128000, https: true, unblock: false, cookie: { deviceId: 'server-device' }, timeout: 10000,
        });
    });

    it.each([-110, 403, 429])('preserves explicit upstream denial %s', async (code) => {
        const denial = { status: 200, body: { code: 200, data: [{ code, url: null }] } };
        const api = {
            playlist_detail: vi.fn(async () => ({ status: 200, body: { code: 200, playlist: { trackIds: [{ id: 42 }], trackCount: 1 } } })),
            song_url_v1: vi.fn(async () => denial),
            song_url: vi.fn(),
        };
        const handle = createNeteaseGuest({ api, playlistIds: ['123'] });
        expect(await handle('song/url/v1', { id: '42' })).toBe(denial);
        expect(api.song_url).not.toHaveBeenCalled();
    });

    it('attributes audio requests to the configured mainland address', async () => {
        const api = {
            playlist_detail: vi.fn(async () => ({ status: 200, body: { code: 200, playlist: { trackIds: [{ id: 42 }], trackCount: 1 } } })),
            song_url_v1: vi.fn(async () => ({ status: 200, body: { code: 200, data: [{ code: 404, url: null }] } })),
            song_url: vi.fn(async () => ({ status: 200, body: { code: 200, data: [{ url: 'https://example.test/audio' }] } })),
        };
        const handle = createNeteaseGuest({ api, playlistIds: ['123'], realIP: '203.0.113.7', prepareAudio: async () => 'server-device' });
        await handle('song/url/v1', { id: '42', realIP: '198.51.100.9' });
        expect(api.song_url_v1).toHaveBeenCalledWith({
            id: '42', level: 'standard', https: true, unblock: false, cookie: { deviceId: 'server-device' }, timeout: 10000, realIP: '203.0.113.7',
        });
        expect(api.song_url).toHaveBeenCalledWith({
            id: '42', br: 128000, https: true, unblock: false, cookie: { deviceId: 'server-device' }, timeout: 10000, realIP: '203.0.113.7',
        });
    });

    it('reports only numeric upstream facts when a snapshot request fails', async () => {
        const api = {
            playlist_detail: vi.fn(async () => { throw Object.assign(new Error('upstream'), { status: 503, body: { code: 460, cookie: 'private' } }); }),
            song_url_v1: vi.fn(),
        };
        const handle = createNeteaseGuest({ api, playlistIds: ['123'] });
        await expect(handle('song/url/v1', { id: '42' })).rejects.toMatchObject({
            stage: 'guest-playlist-snapshot', reason: 'upstream-request', upstreamStatus: 503, upstreamCode: 460,
        });
        expect(api.song_url_v1).not.toHaveBeenCalled();
    });
});
