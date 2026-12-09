import { TagLib, type LoadTagLibOptions } from 'taglib-wasm';
import type { AudioDownloadMetadata } from './metadataTypes';

// Writes tags without re-encoding; reopening the result verifies the bytes that will be downloaded.
export const writeAudioMetadata = async (
    audio: ArrayBuffer,
    metadata: AudioDownloadMetadata,
    options: LoadTagLibOptions,
): Promise<ArrayBuffer> => {
    // Lyrics and cover art are optional: an instrumental with no artwork still downloads.
    const taglib = await TagLib.initialize(options);
    const file = await taglib.open(audio);
    let output: ArrayBuffer;
    try {
        if (!file.isValid()) throw new Error('Invalid audio file');
        if (metadata.title) file.setProperty('TITLE', metadata.title);
        if (metadata.artist) file.setProperty('ARTIST', metadata.artist);
        if (metadata.album) file.setProperty('ALBUM', metadata.album);
        if (metadata.lyrics.trim()) file.setProperty('LYRICS', metadata.lyrics);
        // Writing an empty picture list would strip artwork the source file may already carry.
        if (metadata.cover) {
            const cover = metadata.cover;
            file.setPictures([
                ...file.getPictures().filter(picture => picture.type !== 'FrontCover'),
                { type: 'FrontCover', mimeType: cover.mimeType, data: new Uint8Array(cover.data) },
            ]);
        }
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
        // Each optional field is only verified when it was asked for.
        const wantLyrics = metadata.lyrics.trim().length > 0;
        const lyricsWritten = !wantLyrics || (saved.getProperty('LYRICS') ?? '').includes(metadata.lyrics);
        const coverArt = metadata.cover;
        let coverWritten = true;
        if (coverArt) {
            const picture = saved.getPictures().find(item => item.type === 'FrontCover');
            const expected = new Uint8Array(coverArt.data);
            coverWritten = Boolean(picture) && picture!.mimeType === coverArt.mimeType
                && picture!.data.length === expected.length
                && picture!.data.every((byte, index) => byte === expected[index]);
        }
        if (!saved.isValid() || !lyricsWritten || !coverWritten) {
            throw new Error('Saved audio is missing the requested lyrics or cover');
        }
        return output;
    } finally {
        saved.dispose();
    }
};
