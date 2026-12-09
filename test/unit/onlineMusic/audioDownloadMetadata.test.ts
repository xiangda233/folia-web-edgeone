import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseBuffer } from 'music-metadata';
import { TagLib } from 'taglib-wasm';
import { writeAudioMetadata } from '@/services/onlineMusic/audioDownload/writeAudioMetadata';
import type { AudioDownloadMetadata } from '@/services/onlineMusic/audioDownload/metadataTypes';

// Real containers and an independent tag reader catch format-specific failures mocks would hide.
const wasmBinary = readFileSync(new URL('../../../node_modules/taglib-wasm/dist/taglib-web.wasm', import.meta.url));
const options = { wasmBinary, forceWasmType: 'emscripten' as const };
const cover = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAZkAAAAASUVORK5CYII=', 'base64'));
const metadata: AudioDownloadMetadata = {
    title: '测试歌曲',
    artist: '测试歌手',
    album: '测试专辑',
    lyrics: '[ti:测试歌曲]\n[00:00.00]你好世界\n[00:00.00]Hello world',
    cover: { data: cover.buffer, mimeType: 'image/png' },
};
const fixture = (extension: string): ArrayBuffer => Uint8Array.from(readFileSync(
    new URL(`../../fixtures/audioDownload/tone.${extension}`, import.meta.url),
)).buffer;

describe('embedded audio download metadata', () => {
    it.each(['mp3', 'flac', 'm4a', 'ogg', 'aac'])('embeds Unicode lyrics and cover in %s while preserving encoded audio', async extension => {
        const input = fixture(extension);
        const output = await writeAudioMetadata(input, metadata, options);
        const parsed = await parseBuffer(new Uint8Array(output), { path: `song.${extension}` });
        expect(parsed.common.title).toBe(metadata.title);
        expect(parsed.common.artist).toBe(metadata.artist);
        expect(parsed.common.album).toBe(metadata.album);
        expect(JSON.stringify(parsed.common.lyrics)).toContain('你好世界');
        expect(parsed.common.picture?.[0].data).toEqual(cover);
        if (extension === 'mp3') {
            expect(new TextDecoder().decode(output.slice(-128, -125))).not.toBe('TAG');
        }

        const taglib = await TagLib.initialize(options);
        const before = await taglib.open(input);
        const after = await taglib.open(output);
        try {
            const original = await before.mediaChecksum();
            const updated = await after.mediaChecksum();
            if (original.source === 'audio-payload') expect(updated).toEqual(original);
            expect(after.audioProperties()).toMatchObject({
                sampleRate: before.audioProperties()?.sampleRate,
                channels: before.audioProperties()?.channels,
                codec: before.audioProperties()?.codec,
                durationMs: before.audioProperties()?.durationMs,
            });
        } finally {
            before.dispose();
            after.dispose();
        }
    });

    it.each(['opus', 'wav', 'webm'])('stops when %s cannot persist a cover instead of handing out incomplete audio', async extension => {
        await expect(writeAudioMetadata(fixture(extension), metadata, options)).rejects.toThrow('missing embedded');
    });

    it('rejects missing lyrics or cover instead of producing an incomplete download', async () => {
        await expect(writeAudioMetadata(fixture('mp3'), { ...metadata, lyrics: '' }, options)).rejects.toThrow('required');
        await expect(writeAudioMetadata(fixture('mp3'), {
            ...metadata, cover: { data: new ArrayBuffer(0), mimeType: 'image/png' },
        }, options)).rejects.toThrow('required');
    });

    it('rejects invalid audio', async () => {
        await expect(writeAudioMetadata(new TextEncoder().encode('not audio').buffer, metadata, options)).rejects.toThrow();
    });
});
