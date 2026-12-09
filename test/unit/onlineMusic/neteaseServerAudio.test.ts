import { describe, expect, it, vi } from 'vitest';
import { createNeteaseGuest } from '../../../cloud-functions/_shared/neteaseGuest.mjs';
import { parseServerAudioCookie, projectServerAudio } from '../../../cloud-functions/_shared/neteaseServerAudio.mjs';

function fixture() {
    const api = {
        playlist_detail: vi.fn(async () => ({ status: 200, body: { code: 200, playlist: { trackIds: [{ id: 42 }], trackCount: 1 } } })),
        playlist_track_all: vi.fn(async () => ({ status: 200, body: { code: 200, songs: [] } })),
        song_detail: vi.fn(async () => ({ status: 200, body: { code: 200, songs: [{ id: 42 }] } })),
        lyric_new: vi.fn(async () => ({ status: 200, body: { code: 200 } })),
        song_chorus: vi.fn(async () => ({ status: 200, body: { code: 200 } })),
        song_url_v1: vi.fn(async () => ({ status: 200, body: { code: 200, data: [{ id: 42, code: 200, url: 'https://example.test/anonymous' }] } })),
    };
    const requestServerAudio = vi.fn<(name: string, options: unknown) => Promise<unknown>>(async () => ({
        status: 200,
        cookie: ['MUSIC_U=private-owner'],
        body: { code: 200, cookie: 'private-owner', account: { token: 'private-owner' }, data: [{
            id: 42, code: 200, url: 'https://example.test/audio', freeTrialInfo: null,
            cookie: 'private-owner', nested: { token: 'private-owner' },
        }] },
    }));
    const handle = createNeteaseGuest({ api, playlistIds: ['123'], prepareAudio: async () => 'server-device', requestServerAudio });
    return { api, requestServerAudio, handle };
}

describe('server-owned guest audio', () => {
    it('uses server credentials only after playlist validation and projects the result', async () => {
        const { api, requestServerAudio, handle } = fixture();
        expect((await handle('song/url/v1', { id: '99' }, 'MUSIC_U=private-owner'))?.status).toBe(403);
        expect(requestServerAudio).not.toHaveBeenCalled();
        const answer = await handle('song/url/v1', { id: '42', cookie: 'MUSIC_U=caller', level: 'standard', unblock: 'true' },
            'MUSIC_U=private-owner; __csrf=owner-csrf; deviceId=untrusted-device; extra=discard');
        expect(api.playlist_detail).toHaveBeenCalledWith({ id: '123', n: 100000, cookie: {}, timeout: 10000 });
        expect(requestServerAudio).toHaveBeenCalledExactlyOnceWith('song_url_v1', {
            id: '42', level: 'standard', https: true, unblock: false, timeout: 10000,
            cookie: { MUSIC_U: 'private-owner', __csrf: 'owner-csrf', deviceId: 'server-device' },
        });
        expect(answer).toEqual({ status: 200, body: { code: 200, data: [{ id: 42, code: 200, url: 'https://example.test/audio', freeTrialInfo: null }] } });
        expect(JSON.stringify(answer)).not.toContain('private-owner');
        expect(api.song_url_v1).not.toHaveBeenCalled();
    });

    it.each(['standard', 'exhigh', 'lossless', 'hires', 'jymaster'])('uses the isolated server credential for %s', async level => {
        const { api, requestServerAudio, handle } = fixture();
        const answer = await handle('song/url/v1', { id: '42', level }, 'MUSIC_U=private-owner');
        expect(requestServerAudio).toHaveBeenCalledExactlyOnceWith('song_url_v1', expect.objectContaining({
            level, cookie: { MUSIC_U: 'private-owner', deviceId: 'server-device' }, unblock: false,
        }));
        expect(api.song_url_v1).not.toHaveBeenCalled();
        expect(JSON.stringify(answer)).not.toContain('private-owner');
    });

    it('tries master first for an allowed guest track, and retains the returned fallback tier', async () => {
        const { requestServerAudio, handle } = fixture();
        expect((await handle('song/url/v1', { id: '99', level: 'jymaster' }, 'MUSIC_U=private-owner'))?.status).toBe(403);
        expect(requestServerAudio).not.toHaveBeenCalled();
        requestServerAudio.mockResolvedValueOnce({ status: 200, body: { code: 200, data: [{ code: 404, url: null }] } });
        requestServerAudio.mockResolvedValueOnce({ status: 200, body: {
            code: 200, data: [{ code: 200, url: 'https://example.test/audio', level: 'hires' }],
        } });
        const answer = await handle('song/url/v1', { id: '42', level: 'jymaster' }, 'MUSIC_U=private-owner');
        expect(requestServerAudio.mock.calls.map(([, options]) => options)).toEqual([
            expect.objectContaining({ level: 'jymaster', unblock: false }),
            expect.objectContaining({ level: 'hires', unblock: false }),
        ]);
        expect(answer?.body.data[0]?.level).toBe('hires');
    });

    it('keeps the same credential across quality fallback', async () => {
        const { api, requestServerAudio, handle } = fixture();
        requestServerAudio.mockResolvedValueOnce({ status: 200, body: { code: 200, data: [{ code: 404, url: null }] } });
        await handle('song/url/v1', { id: '42', level: 'hires' }, 'MUSIC_U=private-owner');
        expect(requestServerAudio.mock.calls.map(([, options]) => options)).toEqual([
            expect.objectContaining({ level: 'hires', cookie: { MUSIC_U: 'private-owner', deviceId: 'server-device' } }),
            expect.objectContaining({ level: 'lossless', cookie: { MUSIC_U: 'private-owner', deviceId: 'server-device' } }),
        ]);
        expect(api.song_url_v1).not.toHaveBeenCalled();
    });

    it('does not attach owner credentials to metadata, lyrics or write routes', async () => {
        const { api, requestServerAudio, handle } = fixture();
        for (const route of ['playlist/detail', 'playlist/track/all', 'lyric/new', 'song/chorus']) {
            await handle(route, { id: route.startsWith('playlist/') ? '123' : '42' }, 'MUSIC_U=private-owner');
        }
        for (const route of ['like', 'logout', 'playlist/delete', 'user/account', 'playlist/create']) {
            expect(await handle(route, { id: '42' }, 'MUSIC_U=private-owner')).toBeNull();
        }
        expect(requestServerAudio).not.toHaveBeenCalled();
        for (const call of api.lyric_new.mock.calls) expect(JSON.stringify(call)).not.toContain('private-owner');
    });

    it('reads current configuration per request and leaves anonymous playback intact', async () => {
        const { api, requestServerAudio, handle } = fixture();
        await handle('song/url/v1', { id: '42', serverAudioCookie: 'MUSIC_U=caller' });
        expect(api.song_url_v1).toHaveBeenCalledOnce();
        expect(requestServerAudio).not.toHaveBeenCalled();
        await handle('song/url/v1', { id: '42' }, 'MUSIC_U=first-owner');
        await handle('song/url/v1', { id: '42' }, 'MUSIC_U=rotated-owner');
        expect(requestServerAudio.mock.calls[0][1]).toMatchObject({ cookie: { MUSIC_U: 'first-owner' } });
        expect(requestServerAudio.mock.calls[1][1]).toMatchObject({ cookie: { MUSIC_U: 'rotated-owner' } });
        await handle('song/url/v1', { id: '42' }, '');
        expect(api.song_url_v1).toHaveBeenCalledTimes(2);
    });

    it('preserves previews and explicit denials, and uses the same owner for the 404 fallback', async () => {
        const { requestServerAudio, handle } = fixture();
        for (const data of [
            { id: 42, code: 200, url: 'https://example.test/preview', freeTrialInfo: { start: 0, end: 30 } },
            { id: 42, code: 403, url: null },
            { id: 42, code: 429, url: null },
        ]) {
            requestServerAudio.mockResolvedValueOnce({ status: 200, body: { code: 200, data: [data] } });
            expect((await handle('song/url/v1', { id: '42' }, 'MUSIC_U=private-owner'))?.body.data).toEqual([data]);
        }
        expect(requestServerAudio).toHaveBeenCalledTimes(3);
        requestServerAudio.mockResolvedValueOnce({ status: 200, body: { code: 200, data: [{ id: 42, code: 404, url: null }] } });
        await handle('song/url/v1', { id: '42' }, 'MUSIC_U=private-owner');
        expect(requestServerAudio.mock.calls[4]).toEqual(['song_url', {
            id: '42', br: 128000, https: true, unblock: false, timeout: 10000,
            cookie: { MUSIC_U: 'private-owner', deviceId: 'server-device' },
        }]);
    });

    it('rejects malformed configured credentials without exposing their contents', async () => {
        const { requestServerAudio, handle } = fixture();
        for (const raw of ['wrong-key=private-owner', 'MUSIC_U=private-owner\r\nx=1', 'MUSIC_U=' + 'x'.repeat(16384)]) {
            await expect(handle('song/url/v1', { id: '42' }, raw)).rejects.toMatchObject({
                stage: 'guest-audio-config', reason: 'invalid-server-cookie', cause: undefined,
            });
        }
        expect(requestServerAudio).not.toHaveBeenCalled();
        expect(parseServerAudioCookie('  ')).toBeNull();
    });

    it('retains trial markers but drops unknown nested and envelope fields', () => {
        const answer = projectServerAudio({ status: 200, cookie: 'secret', body: { code: 200, token: 'secret', data: [{
            id: 42, url: null, freeTrialInfo: { start: 0, end: 30, cookie: 'secret' }, token: 'secret',
        }] } });
        expect(answer.body.data).toEqual([{ id: 42, url: null, freeTrialInfo: { start: 0, end: 30 } }]);
        expect(JSON.stringify(answer)).not.toContain('secret');
    });
});
