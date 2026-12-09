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
    lyrics: string;
    cover: { data: ArrayBuffer; mimeType: string };
}
