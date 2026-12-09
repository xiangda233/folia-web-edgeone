import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LyricData, OnlineLyricsState, SongResult } from '@/types';
import type * as OnlineLyricsStateModule from '@/utils/onlineLyricsState';
import { loadAudioDownloadMetadata } from '@/services/onlineMusic/audioDownload/downloadMetadata';
import { omni } from '@/services/onlineMusic/omni';
import { readCachedPlaybackLyrics } from '@/services/onlineMusic/cachedPlaybackLyrics';
import { loadOnlineLyricsState } from '@/utils/onlineLyricsState';
import { fetchCoverBlob } from '@/services/coverCache';
import { getSongCoverUrl } from '@/services/onlineMusic/songMetadata';

// Selected lyrics and failures must be handled before any incomplete audio is offered to the user.
vi.mock('@/services/onlineMusic/omni', () => ({ omni: { getLyrics: vi.fn() } }));
vi.mock('@/services/onlineMusic/cachedPlaybackLyrics', () => ({ readCachedPlaybackLyrics: vi.fn() }));
vi.mock('@/utils/onlineLyricsState', async importOriginal => ({
    ...await importOriginal<typeof OnlineLyricsStateModule>(),
    loadOnlineLyricsState: vi.fn(),
}));
vi.mock('@/services/coverCache', () => ({ fetchCoverBlob: vi.fn() }));
vi.mock('@/services/onlineMusic/songMetadata', () => ({ getSongCoverUrl: vi.fn() }));
vi.mock('@/services/lyricExport/lyricCacheMetadata', () => ({
    songToExportMetadata: () => ({ title: 'Song', artist: 'Singer', album: 'Album' }),
}));
vi.mock('@/services/lyricExport/applyUserAdjustments', () => ({ applyUserAdjustments: vi.fn((value: unknown) => value) }));

const song = { id: 'download-song', name: 'Song', sourceRef: { kind: 'online', providerId: 'fixture', mediaId: 'song' } } as SongResult;
const lyrics = (text: string): LyricData => ({
    lines: [{ startTime: 0, endTime: 2, fullText: text, words: [] }],
    isWordByWord: false,
});
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAZkAAAAASUVORK5CYII=', 'base64');

beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(loadOnlineLyricsState).mockResolvedValue(null);
    vi.mocked(readCachedPlaybackLyrics).mockResolvedValue(lyrics('Cached lyrics'));
    vi.mocked(getSongCoverUrl).mockReturnValue('https://cdn.example.test/cover.png');
    vi.mocked(fetchCoverBlob).mockResolvedValue(new Blob([png], { type: 'application/octet-stream' }));
});

describe('loadAudioDownloadMetadata', () => {
    it('reuses cached lyrics and identifies artwork from real bytes', async () => {
        const result = await loadAudioDownloadMetadata(song);
        expect(result.lyrics).toContain('[00:00.00]Cached lyrics');
        expect(result.cover?.mimeType).toBe('image/png');
        expect(new Uint8Array(result.cover!.data)).toEqual(new Uint8Array(png));
        expect(omni.getLyrics).not.toHaveBeenCalled();
    });

    it.each([
        { lyricsSource: 'imported', importedLyrics: lyrics('Imported lyrics') },
        { lyricsSource: 'online', hasOnlineOverride: true, onlineOverrideLyrics: lyrics('Matched lyrics') },
    ] satisfies OnlineLyricsState[])('keeps the chosen lyric source: $lyricsSource', async state => {
        vi.mocked(loadOnlineLyricsState).mockResolvedValue(state);
        const result = await loadAudioDownloadMetadata(song);
        expect(result.lyrics).toMatch(/Imported lyrics|Matched lyrics/);
        expect(result.lyrics).not.toContain('Cached lyrics');
        expect(omni.getLyrics).not.toHaveBeenCalled();
    });

    it('asks the song-aware Omni API when no cached or chosen lyrics exist', async () => {
        vi.mocked(readCachedPlaybackLyrics).mockResolvedValue(null);
        vi.mocked(omni.getLyrics).mockResolvedValue({ lyrics: lyrics('Provider lyrics'), isPureMusic: false });
        expect((await loadAudioDownloadMetadata(song)).lyrics).toContain('Provider lyrics');
        expect(omni.getLyrics).toHaveBeenCalledWith(song);
    });

    it('saves an explicit instrumental selection with no lyrics instead of the provider text', async () => {
        vi.mocked(loadOnlineLyricsState).mockResolvedValue({ lyricsSource: 'online', hasOnlineOverride: true, onlineOverrideLyrics: null });
        const result = await loadAudioDownloadMetadata(song);
        expect(result.lyrics).toBe('');
        expect(result.cover?.mimeType).toBe('image/png');
        expect(omni.getLyrics).not.toHaveBeenCalled();
    });

    it('returns empty lyrics when the provider has none, so the song still downloads', async () => {
        vi.mocked(readCachedPlaybackLyrics).mockResolvedValue(null);
        vi.mocked(omni.getLyrics).mockResolvedValue({ lyrics: null, isPureMusic: false });
        const result = await loadAudioDownloadMetadata(song);
        expect(result.lyrics).toBe('');
        expect(result.cover).not.toBeNull();
    });

    it('accepts a track the provider flags as pure music', async () => {
        vi.mocked(readCachedPlaybackLyrics).mockResolvedValue(null);
        vi.mocked(omni.getLyrics).mockResolvedValue({ lyrics: lyrics('whatever'), isPureMusic: true });
        expect((await loadAudioDownloadMetadata(song)).lyrics).toBe('');
    });

    it('accepts lyrics that hold no real line', async () => {
        vi.mocked(readCachedPlaybackLyrics).mockResolvedValue({ lines: [{ startTime: 0, endTime: 2, fullText: '   ', words: [] }], isWordByWord: false });
        expect((await loadAudioDownloadMetadata(song)).lyrics).toBe('');
    });

    it('returns no cover when the song carries no artwork', async () => {
        vi.mocked(getSongCoverUrl).mockReturnValue(undefined);
        const result = await loadAudioDownloadMetadata(song);
        expect(result.cover).toBeNull();
        expect(result.lyrics).toContain('Cached lyrics');
    });

    it('treats an HTTP error document as missing artwork instead of failing', async () => {
        vi.mocked(fetchCoverBlob).mockResolvedValue(new Blob(['<html>Error</html>'], { type: 'image/png' }));
        const result = await loadAudioDownloadMetadata(song);
        expect(result.cover).toBeNull();
        expect(result.lyrics).toContain('Cached lyrics');
    });

    it('still reports a lyrics request that fails', async () => {
        vi.mocked(readCachedPlaybackLyrics).mockResolvedValue(null);
        vi.mocked(omni.getLyrics).mockRejectedValue(new Error('network down'));
        await expect(loadAudioDownloadMetadata(song)).rejects.toMatchObject({ reason: 'lyrics' });
    });

    it('still reports a cover request that fails', async () => {
        vi.mocked(fetchCoverBlob).mockRejectedValue(new Error('network down'));
        await expect(loadAudioDownloadMetadata(song)).rejects.toMatchObject({ reason: 'cover' });
    });
});
