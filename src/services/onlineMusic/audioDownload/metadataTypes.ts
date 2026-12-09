// Shared download metadata and failures, kept free of provider and browser dependencies.
export type AudioDownloadMetadataFailure = 'lyrics' | 'cover' | 'embedding';

export class AudioDownloadMetadataError extends Error {
    constructor(readonly reason: AudioDownloadMetadataFailure, options?: ErrorOptions) {
        super(`Audio download metadata failed: ${reason}`, options);
        this.name = 'AudioDownloadMetadataError';
    }
}

export interface AudioDownloadMetadata {
    title?: string;
    artist?: string;
    album?: string;
    /** Empty means this song has nothing to embed: instrumental, or a result with no real line. */
    lyrics: string;
    /** Null means no usable cover art; the file then keeps no picture tag at all. */
    cover: { data: ArrayBuffer; mimeType: string } | null;
}
