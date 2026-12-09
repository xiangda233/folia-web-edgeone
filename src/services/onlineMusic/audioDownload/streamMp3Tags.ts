import type { AudioDownloadMetadata } from './metadataTypes';
import { joinAudioBytes } from './audioStreamReader';

// ID3v2.3 uses UTF-16 text for broad player compatibility; audio frames are passed through untouched.
const ascii = (text: string) => new TextEncoder().encode(text);
const utf16 = (text: string) => {
    const bytes = new Uint8Array(2 + text.length * 2);
    bytes.set([0xff, 0xfe]);
    const view = new DataView(bytes.buffer);
    for (let index = 0; index < text.length; index++) view.setUint16(2 + index * 2, text.charCodeAt(index), true);
    return bytes;
};
const frame = (id: string, data: Uint8Array) => {
    const header = new Uint8Array(10);
    header.set(ascii(id));
    new DataView(header.buffer).setUint32(4, data.length);
    return joinAudioBytes(header, data);
};

export const buildMp3DownloadTags = (metadata: AudioDownloadMetadata): Uint8Array => {
    const parts: Uint8Array[] = [];
    for (const [id, text] of [['TIT2', metadata.title], ['TPE1', metadata.artist], ['TALB', metadata.album]] as const) {
        if (text) parts.push(frame(id, joinAudioBytes(Uint8Array.of(1), utf16(text))));
    }
    parts.push(frame('USLT', joinAudioBytes(Uint8Array.of(1), ascii('eng'), Uint8Array.of(0xff, 0xfe, 0, 0), utf16(metadata.lyrics))));
    parts.push(frame('APIC', joinAudioBytes(Uint8Array.of(0), ascii(metadata.cover.mimeType), Uint8Array.of(0, 3, 0), new Uint8Array(metadata.cover.data))));
    const body = joinAudioBytes(...parts);
    if (body.length > 32 * 1024 * 1024) throw new Error('Audio metadata exceeds size limit');
    const header = Uint8Array.of(0x49, 0x44, 0x33, 3, 0, 0,
        (body.length >>> 21) & 127, (body.length >>> 14) & 127, (body.length >>> 7) & 127, body.length & 127);
    return joinAudioBytes(header, body);
};
