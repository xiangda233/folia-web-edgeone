import { describe, it, expect, vi } from 'vitest';
import { createNeteaseGuest } from '../../../cloud-functions/_shared/neteaseGuest.mjs';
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
});
