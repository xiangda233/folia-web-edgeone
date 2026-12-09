import type { AudioDownloadMetadata } from './metadataTypes';
import { type AudioStreamReader, joinAudioBytes } from './audioStreamReader';

// Rebuild FLAC metadata only; preserve STREAMINFO, seek tables, and the encoded audio verbatim.
const text = new TextEncoder();
const number = (value: number, littleEndian = false) => {
    const bytes = new Uint8Array(4);
    new DataView(bytes.buffer).setUint32(0, value, littleEndian);
    return bytes;
};
const field = (value: string) => {
    const bytes = text.encode(value);
    return joinAudioBytes(number(bytes.length, true), bytes);
};
const comments = (original: Uint8Array, metadata: AudioDownloadMetadata): Uint8Array => {
    const kept: Uint8Array[] = [];
    if (original.length) {
        const view = new DataView(original.buffer, original.byteOffset, original.byteLength);
        const take = (offset: number) => {
            if (offset + 4 > original.length) throw new Error('Invalid FLAC comments');
            const end = offset + 4 + view.getUint32(offset, true);
            if (end > original.length) throw new Error('Invalid FLAC comment length');
            return end;
        };
        let offset = take(0);
        if (offset + 4 > original.length) throw new Error('Invalid FLAC comment count');
        const count = view.getUint32(offset, true);
        offset += 4;
        for (let index = 0; index < count; index++) {
            const end = take(offset);
            const value = new TextDecoder().decode(original.subarray(offset + 4, end));
            if (!/^(TITLE|ARTIST|ALBUM|LYRICS|UNSYNCEDLYRICS|METADATA_BLOCK_PICTURE)=/i.test(value)) kept.push(original.subarray(offset, end));
            offset = end;
        }
    }
    for (const [key, value] of [['TITLE', metadata.title], ['ARTIST', metadata.artist], ['ALBUM', metadata.album], ['LYRICS', metadata.lyrics]]) {
        if (value) kept.push(field(`${key}=${value}`));
    }
    return joinAudioBytes(field('Folia'), number(kept.length, true), ...kept);
};
const picture = (metadata: AudioDownloadMetadata) => {
    const mime = text.encode(metadata.cover.mimeType);
    const data = new Uint8Array(metadata.cover.data);
    // Zero dimensions mean unknown; readers obtain the actual dimensions from the image itself.
    return joinAudioBytes(number(3), number(mime.length), mime, number(0),
        number(0), number(0), number(0), number(0), number(data.length), data);
};

export const buildFlacDownloadHeader = async (reader: AudioStreamReader, metadata: AudioDownloadMetadata): Promise<Uint8Array> => {
    const blocks: Array<{ type: number; data: Uint8Array }> = [];
    let originalComments: Uint8Array = new Uint8Array();
    let size = 0;
    for (;;) {
        const header = await reader.read(4);
        const type = header[0] & 127;
        const length = header[1] * 65536 + header[2] * 256 + header[3];
        size += length + 4;
        if (size > 32 * 1024 * 1024 || type === 127) throw new Error('Invalid FLAC metadata');
        const data = await reader.read(length);
        if (!blocks.length && (type !== 0 || length !== 34)) throw new Error('Missing FLAC STREAMINFO');
        if (type === 4) originalComments = data;
        else if (type !== 1 && type !== 6) blocks.push({ type, data });
        if (header[0] & 128) break;
    }
    blocks.push({ type: 4, data: comments(originalComments, metadata) }, { type: 6, data: picture(metadata) });
    const encoded = blocks.map(({ type, data }, index) => {
        if (data.length > 0xffffff) throw new Error('FLAC metadata block exceeds size limit');
        return joinAudioBytes(Uint8Array.of(type | (index === blocks.length - 1 ? 128 : 0),
            data.length >>> 16, (data.length >>> 8) & 255, data.length & 255), data);
    });
    return joinAudioBytes(text.encode('fLaC'), ...encoded);
};
