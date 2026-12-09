import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SongResult } from '@/types';
import type { OmniAudioSource } from '@/types/onlineMusic';
import { omni } from '@/services/onlineMusic/omni';
import { triggerBlobDownload } from '@/utils/downloadBlob';
import { downloadOnlineSongAudio, resolveAudioDownloadExtension } from '@/services/onlineMusic/downloadAudio';
import { loadAudioDownloadMetadata } from '@/services/onlineMusic/audioDownload/downloadMetadata';
import { embedAudioMetadata } from '@/services/onlineMusic/audioDownload/embedAudioMetadata';
import { AudioDownloadMetadataError } from '@/services/onlineMusic/audioDownload/metadataTypes';
import { readFileSync } from 'node:fs';
import { getBrowserDownloadWorker, saveBrowserDownload } from '@/services/onlineMusic/audioDownload/browserDownload';

vi.mock('@/services/onlineMusic/omni', () => ({
    omni: {
        getAudioSource: vi.fn(),
        isPreviewAudioSource: vi.fn(),
    },
}));
vi.mock('@/utils/downloadBlob', () => ({ triggerBlobDownload: vi.fn() }));
vi.mock('@/services/onlineMusic/audioDownload/downloadMetadata', () => ({ loadAudioDownloadMetadata: vi.fn() }));
vi.mock('@/services/onlineMusic/audioDownload/embedAudioMetadata', () => ({ embedAudioMetadata: vi.fn() }));
vi.mock('@/services/onlineMusic/audioDownload/browserDownload', () => ({ getBrowserDownloadWorker: vi.fn(), saveBrowserDownload: vi.fn() }));

const song = {
    id: '42',
    name: 'Night of Knights',
    sourceRef: { kind: 'online', providerId: 'netease', mediaId: '42' },
} as SongResult;

const audioSource = (patch: Partial<OmniAudioSource> = {}): OmniAudioSource => ({
    url: 'https://cdn.example.test/song.flac',
    fetchedAt: 1,
    quality: 'hires',
    ...patch,
});

beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getBrowserDownloadWorker).mockResolvedValue(null);
    vi.mocked(omni.isPreviewAudioSource).mockReturnValue(false);
    vi.mocked(loadAudioDownloadMetadata).mockResolvedValue({
        lyrics: '[00:00.00]Hello',
        cover: { data: new ArrayBuffer(1), mimeType: 'image/png' },
    });
    vi.mocked(embedAudioMetadata).mockImplementation(async () => new Blob(['tagged audio']));
});

afterEach(() => {
    vi.unstubAllGlobals();
});

describe('downloadOnlineSongAudio', () => {
    it('names FLAC from its bytes even when the CDN and URL claim MP3', async () => {
        vi.mocked(omni.getAudioSource).mockResolvedValue(audioSource({ url: 'https://cdn.example.test/wrong.mp3' }));
        const bytes = readFileSync(new URL('../../fixtures/audioDownload/tone.flac', import.meta.url));
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(bytes, { headers: { 'content-type': 'audio/mpeg' } })));
        await expect(downloadOnlineSongAudio(song, 'hires')).resolves.toEqual({ kind: 'downloaded' });
        expect(triggerBlobDownload).toHaveBeenCalledWith(expect.any(Blob), 'Night of Knights.flac');
    });

    it.each(['mp3', 'flac'])('streams real %s through the same download entry without using Blob embedding', async extension => {
        vi.mocked(omni.getAudioSource).mockResolvedValue(audioSource());
        const bytes = readFileSync(new URL(`../../fixtures/audioDownload/tone.${extension}`, import.meta.url));
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(bytes, { headers: { 'content-type': 'audio/mpeg' } })));
        const worker = {} as ServiceWorker;
        vi.mocked(getBrowserDownloadWorker).mockResolvedValue(worker);
        vi.mocked(saveBrowserDownload).mockImplementation(async (_worker, stream) => { await new Response(stream).arrayBuffer(); });
        await expect(downloadOnlineSongAudio(song, 'hires')).resolves.toEqual({ kind: 'downloaded' });
        expect(saveBrowserDownload).toHaveBeenCalledWith(worker, expect.any(ReadableStream), `Night of Knights.${extension}`, extension === 'mp3' ? 'audio/mpeg' : 'audio/flac');
        expect(embedAudioMetadata).not.toHaveBeenCalled();
        expect(triggerBlobDownload).not.toHaveBeenCalled();
    });

    it('asks Omni for the selected quality and downloads the returned audio bytes', async () => {
        vi.mocked(omni.getAudioSource).mockResolvedValue(audioSource());
        const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(new Response(new Blob(['audio']), {
            status: 200,
            headers: { 'content-type': 'audio/flac' },
        }));
        vi.stubGlobal('fetch', fetchMock);

        await expect(downloadOnlineSongAudio(song, 'hires')).resolves.toEqual({ kind: 'downloaded' });

        expect(omni.getAudioSource).toHaveBeenCalledWith(song, 'hires');
        expect(fetchMock).toHaveBeenCalledWith('https://cdn.example.test/song.flac', {
            mode: 'cors',
            credentials: 'same-origin',
        });
        expect(triggerBlobDownload).toHaveBeenCalledWith(expect.any(Blob), 'Night of Knights.flac');
        expect(loadAudioDownloadMetadata).toHaveBeenCalledWith(song);
        expect(embedAudioMetadata).toHaveBeenCalledTimes(1);
        const downloaded = vi.mocked(triggerBlobDownload).mock.calls[0][0];
        expect(await downloaded.text()).toBe('tagged audio');
        expect(triggerBlobDownload).toHaveBeenCalledTimes(1);
    });

    it('downloads the confirmed NetEase master with both metadata writes', async () => {
        vi.mocked(omni.getAudioSource).mockResolvedValue(audioSource({ quality: 'jymaster' }));
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(new Blob(['master audio']), {
            headers: { 'content-type': 'audio/flac' },
        })));
        await expect(downloadOnlineSongAudio(song, 'jymaster')).resolves.toEqual({ kind: 'downloaded' });
        expect(omni.getAudioSource).toHaveBeenCalledWith(song, 'jymaster');
        expect(embedAudioMetadata).toHaveBeenCalledWith(expect.any(Blob), expect.objectContaining({
            lyrics: expect.any(String), cover: expect.objectContaining({ data: expect.any(ArrayBuffer) }),
        }));
        expect(triggerBlobDownload).toHaveBeenCalledWith(expect.any(Blob), 'Night of Knights.flac');
    });

    it('does not label a lower tier as a NetEase master download', async () => {
        vi.mocked(omni.getAudioSource).mockResolvedValue(audioSource({ quality: 'hires' }));
        const fetchMock = vi.fn<typeof fetch>();
        vi.stubGlobal('fetch', fetchMock);
        await expect(downloadOnlineSongAudio(song, 'jymaster')).resolves.toEqual({ kind: 'master-unavailable' });
        expect(fetchMock).not.toHaveBeenCalled();
        expect(embedAudioMetadata).not.toHaveBeenCalled();
        expect(triggerBlobDownload).not.toHaveBeenCalled();
    });

    it('does not fetch a preview clip as if it were the full song', async () => {
        vi.mocked(omni.getAudioSource).mockResolvedValue(audioSource({ preview: true }));
        const fetchMock = vi.fn<typeof fetch>();
        vi.stubGlobal('fetch', fetchMock);

        await expect(downloadOnlineSongAudio(song, 'hires')).resolves.toEqual({ kind: 'preview' });
        expect(fetchMock).not.toHaveBeenCalled();
        expect(triggerBlobDownload).not.toHaveBeenCalled();
        expect(loadAudioDownloadMetadata).not.toHaveBeenCalled();
    });

    it('returns unavailable when Omni has no audio URL', async () => {
        vi.mocked(omni.getAudioSource).mockResolvedValue(null);
        await expect(downloadOnlineSongAudio(song, 'hires')).resolves.toEqual({ kind: 'unavailable' });
        expect(triggerBlobDownload).not.toHaveBeenCalled();
    });

    it('does not request an online source for a local song', async () => {
        const localSong = {
            ...song,
            sourceRef: { kind: 'local', mediaId: 'local-1' },
        } as SongResult;
        await expect(downloadOnlineSongAudio(localSong, 'hires')).resolves.toEqual({ kind: 'unsupported' });
        expect(omni.getAudioSource).not.toHaveBeenCalled();
    });

    it('surfaces an HTTP failure instead of saving an error response as audio', async () => {
        vi.mocked(omni.getAudioSource).mockResolvedValue(audioSource());
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 403 })));
        await expect(downloadOnlineSongAudio(song, 'hires')).rejects.toThrow('HTTP 403');
        expect(triggerBlobDownload).not.toHaveBeenCalled();
    });

    it.each(['lyrics', 'cover', 'embedding'] as const)('does not download extra or incomplete files when %s fails', async reason => {
        vi.mocked(omni.getAudioSource).mockResolvedValue(audioSource());
        vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValue(new Response(new Blob(['audio']))));
        const failure = new AudioDownloadMetadataError(reason);
        if (reason === 'embedding') vi.mocked(embedAudioMetadata).mockRejectedValue(failure);
        else vi.mocked(loadAudioDownloadMetadata).mockRejectedValue(failure);
        await expect(downloadOnlineSongAudio(song, 'hires')).rejects.toBe(failure);
        expect(triggerBlobDownload).not.toHaveBeenCalled();
    });
});

describe('resolveAudioDownloadExtension', () => {
    it('prefers the media response MIME type', () => {
        expect(resolveAudioDownloadExtension('audio/flac; charset=binary', 'https://cdn.example.test/song.mp3')).toBe('flac');
    });

    it('falls back to a known extension in the URL', () => {
        expect(resolveAudioDownloadExtension('application/octet-stream', 'https://cdn.example.test/song.m4a?token=1')).toBe('m4a');
    });

    it('uses a neutral extension when the format is unknown', () => {
        expect(resolveAudioDownloadExtension(null, 'https://cdn.example.test/media?id=42')).toBe('audio');
    });
});
