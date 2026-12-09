import { TagLib, type LoadTagLibOptions } from 'taglib-wasm';
import type { AudioDownloadMetadata } from './metadataTypes';

// Writes tags without re-encoding; reopening the result verifies the bytes that will be downloaded.
export const writeAudioMetadata = async (
    audio: ArrayBuffer,
    metadata: AudioDownloadMetadata,
    options: LoadTagLibOptions,
): Promise<ArrayBuffer> => {
    if (!metadata.lyrics.trim() || !metadata.cover.data.byteLength) throw new Error('Lyrics and cover are required');
    const taglib = await TagLib.initialize(options);
    const file = await taglib.open(audio);
    let output: ArrayBuffer;
    try {
        if (!file.isValid()) throw new Error('Invalid audio file');
        if (metadata.title) file.setProperty('TITLE', metadata.title);
        if (metadata.artist) file.setProperty('ARTIST', metadata.artist);
        if (metadata.album) file.setProperty('ALBUM', metadata.album);
        file.setProperty('LYRICS', metadata.lyrics);
        file.setPictures([
            ...file.getPictures().filter(picture => picture.type !== 'FrontCover'),
            { type: 'FrontCover', mimeType: metadata.cover.mimeType, data: new Uint8Array(metadata.cover.data) },
        ]);
        if (!file.save()) throw new Error('Saving audio metadata failed');
        output = new Uint8Array(file.getFileBuffer()).buffer;
        // A newly synthesized ID3v1 tail changes Xing's byte count and makes FFmpeg drop the
        // gapless end trim. Keep an originally ID3v1-free MP3 free of that redundant legacy tag.
        const hasId3v1 = (bytes: ArrayBuffer): boolean => bytes.byteLength >= 128
            && new TextDecoder().decode(bytes.slice(-128, -125)) === 'TAG';
        if (file.getFormat() === 'MP3' && !hasId3v1(audio) && hasId3v1(output)) output = output.slice(0, -128);
    } finally {
        file.dispose();
    }
    const saved = await taglib.open(output);
    try {
        const cover = saved.getPictures().find(picture => picture.type === 'FrontCover');
        const expected = new Uint8Array(metadata.cover.data);
        if (!saved.isValid() || !saved.getProperty('LYRICS')?.includes(metadata.lyrics)
            || cover?.mimeType !== metadata.cover.mimeType || cover.data.length !== expected.length
            || !cover.data.every((byte, index) => byte === expected[index])) {
            throw new Error('Saved audio is missing embedded lyrics or cover');
        }
        return output;
    } finally {
        saved.dispose();
    }
};
