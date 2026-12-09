import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBuffer } from 'music-metadata';
import { streamAudioMetadata } from '@/services/onlineMusic/audioDownload/streamAudioMetadata';
import { detectAudioDownloadExtension } from '@/services/onlineMusic/audioDownload/audioFormat';
import { peekAudioStream } from '@/services/onlineMusic/audioDownload/peekAudioStream';
import type { AudioDownloadMetadata } from '@/services/onlineMusic/audioDownload/metadataTypes';

// Real fixtures and independent parsing cover split headers, preservation, and bounded reads.
const fixture = (ext: string) => new Uint8Array(readFileSync(new URL(`../../fixtures/audioDownload/tone.${ext}`, import.meta.url)));
const cover = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAZkAAAAASUVORK5CYII=', 'base64'));
const metadata: AudioDownloadMetadata = {
    title: '群青', artist: '测试歌手', album: '测试专辑',
    lyrics: '[00:00.00]你好世界\n[00:01.00]Hello world', cover: { data: cover.buffer, mimeType: 'image/png' },
};
const chunked = (bytes: Uint8Array, size: number, cancel?: () => void) => {
    let offset = 0;
    return new ReadableStream<Uint8Array>({
        pull(controller) {
            if (offset === bytes.length) { controller.close(); return; }
            const next = bytes.slice(offset, offset + size);
            offset += next.length;
            controller.enqueue(next);
        },
        cancel,
    }, { highWaterMark: 0 });
};
const payload = (bytes: Uint8Array, extension: string) => {
    let offset = 0;
    if (extension === 'flac') {
        offset = 4;
        for (;;) {
            const last = bytes[offset] & 128;
            offset += 4 + bytes[offset + 1] * 65536 + bytes[offset + 2] * 256 + bytes[offset + 3];
            if (last) break;
        }
    } else {
        while (new TextDecoder().decode(bytes.subarray(offset, offset + 3)) === 'ID3') {
            offset += 10 + bytes[offset + 6] * 2097152 + bytes[offset + 7] * 16384 + bytes[offset + 8] * 128 + bytes[offset + 9];
        }
    }
    return bytes.subarray(offset);
};

describe('streamed MP3 and FLAC downloads', () => {
    it.each(['mp3', 'flac'])('embeds Unicode metadata into %s across one-byte chunks without altering audio', async ext => {
        const input = fixture(ext);
        const tagged = await streamAudioMetadata(chunked(input, 1), metadata);
        const output = new Uint8Array(await new Response(tagged.stream).arrayBuffer());
        const parsed = await parseBuffer(output, { path: `song.${ext}` });
        expect(parsed.common).toMatchObject({ title: metadata.title, artist: metadata.artist, album: metadata.album });
        expect(JSON.stringify(parsed.common.lyrics)).toContain('你好世界');
        expect(parsed.common.picture?.[0].data).toEqual(cover);
        expect(payload(output, ext)).toEqual(payload(input, ext));
        const before = await parseBuffer(input, { path: `original.${ext}` });
        expect(parsed.format.sampleRate).toBe(before.format.sampleRate);
        expect(parsed.format.bitsPerSample).toBe(before.format.bitsPerSample);
        expect(parsed.format.duration).toBe(before.format.duration);
    });

    it('emits metadata before the source finishes and propagates cancellation upstream', async () => {
        const bytes = fixture('mp3');
        let reads = 0;
        let cancelled = false;
        const input = new ReadableStream<Uint8Array>({
            pull(controller) { reads++; controller.enqueue(bytes); },
            cancel() { cancelled = true; },
        }, { highWaterMark: 0 });
        const output = await streamAudioMetadata(input, metadata);
        expect(reads).toBe(1);
        const reader = output.stream.getReader();
        expect((await reader.read()).value?.length).toBeGreaterThan(0);
        expect(reads).toBe(1);
        await reader.cancel();
        expect(cancelled).toBe(true);
    });

    it('cancels malformed input before handing out a download', async () => {
        let cancelled = false;
        await expect(streamAudioMetadata(chunked(new TextEncoder().encode('not audio'), 1, () => { cancelled = true; }), metadata)).rejects.toThrow('embedding');
        expect(cancelled).toBe(true);
    });

    it('preserves every byte when replaying a sniffed stream', async () => {
        const bytes = fixture('flac');
        const { prefix, stream } = await peekAudioStream(chunked(bytes, 17));
        expect(prefix).toEqual(bytes.subarray(0, 4100));
        expect(new Uint8Array(await new Response(stream).arrayBuffer())).toEqual(bytes);
    });

    it.each(['mp3', 'flac', 'm4a', 'ogg', 'aac'])('identifies real %s before misleading MIME and URL suffixes', async ext => {
        await expect(detectAudioDownloadExtension(fixture(ext), 'audio/mpeg', 'https://cdn.test/wrong.mp3')).resolves.toBe(ext);
    });
});
