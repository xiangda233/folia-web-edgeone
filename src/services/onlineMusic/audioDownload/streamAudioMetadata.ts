import { AudioDownloadMetadataError, type AudioDownloadMetadata } from './metadataTypes';
import { AudioStreamReader, joinAudioBytes } from './audioStreamReader';
import { buildFlacDownloadHeader } from './streamFlacTags';
import { buildMp3DownloadTags } from './streamMp3Tags';

// Only metadata is buffered. Every audio chunk waits for downstream demand before reading again.
export const streamAudioMetadata = async (input: ReadableStream<Uint8Array>, metadata: AudioDownloadMetadata) => {
    const reader = new AudioStreamReader(input);
    try {
        if (!metadata.lyrics.trim() || !metadata.cover.data.byteLength) throw new Error('Lyrics and cover are required');
        let first = await reader.read(4);
        let skipped = 0;
        while (first[0] === 0x49 && first[1] === 0x44 && first[2] === 0x33) {
            const rest = await reader.read(6);
            if (![3, 4, 2].includes(first[3]) || rest.subarray(2).some(byte => byte > 127)) throw new Error('Invalid ID3 header');
            const size = rest[2] * 2097152 + rest[3] * 16384 + rest[4] * 128 + rest[5];
            const footer = first[3] === 4 && (rest[1] & 16) ? 10 : 0;
            skipped += size + footer + 10;
            if (skipped > 32 * 1024 * 1024) throw new Error('Audio metadata exceeds size limit');
            await reader.read(size + footer);
            first = await reader.read(4);
        }
        const flac = new TextDecoder().decode(first) === 'fLaC';
        // MPEG Layer III sync, legal version/bitrate/sample-rate; exclude ADTS AAC.
        const mp3 = first[0] === 255 && (first[1] & 0xe0) === 0xe0 && (first[1] & 6) === 2
            && (first[1] & 0x18) !== 8 && (first[2] >>> 4) !== 15 && (first[2] & 12) !== 12;
        if (!flac && !mp3) throw new Error('Streaming requires MP3 or FLAC');
        const header = flac ? await buildFlacDownloadHeader(reader, metadata) : joinAudioBytes(buildMp3DownloadTags(metadata), first);
        let prefix: Uint8Array | null = header;
        const stream = new ReadableStream<Uint8Array>({
            async pull(controller) {
                try {
                    if (prefix) { controller.enqueue(prefix); prefix = null; return; }
                    const chunk = await reader.readChunk();
                    if (chunk) controller.enqueue(chunk);
                    else { controller.close(); await reader.cancel(); }
                } catch (error) { controller.error(error); await reader.cancel(error); }
            },
            cancel: reason => reader.cancel(reason),
        }, { highWaterMark: 0 });
        return { stream, extension: flac ? 'flac' : 'mp3', mimeType: flac ? 'audio/flac' : 'audio/mpeg' };
    } catch (error) {
        await reader.cancel(error);
        throw new AudioDownloadMetadataError('embedding', { cause: error });
    }
};
