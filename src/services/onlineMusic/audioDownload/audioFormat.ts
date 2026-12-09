import { fileTypeFromBuffer } from 'file-type/core';

// Detect the container from bytes before consulting unreliable CDN headers or URL suffixes.
const MIME_EXTENSIONS: Record<string, string> = {
    'audio/aac': 'aac', 'audio/flac': 'flac', 'audio/x-flac': 'flac',
    'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a',
    'audio/ogg': 'ogg', 'audio/opus': 'opus', 'audio/wav': 'wav', 'audio/x-wav': 'wav',
    'audio/webm': 'webm',
};
const EXTENSIONS = new Set(['aac', 'flac', 'mp3', 'm4a', 'ogg', 'opus', 'wav', 'webm', 'aiff', 'wma']);

export const resolveAudioDownloadExtension = (contentType: string | null, rawUrl: string): string => {
    const mime = contentType?.split(';', 1)[0]?.trim().toLowerCase();
    if (mime && MIME_EXTENSIONS[mime]) return MIME_EXTENSIONS[mime];
    try {
        const extension = new URL(rawUrl).pathname.split('.').pop()?.toLowerCase();
        if (extension && EXTENSIONS.has(extension)) return extension;
    } catch {
        // Unknown URLs use the neutral extension below.
    }
    return 'audio';
};

export const detectAudioDownloadExtension = async (bytes: Uint8Array, contentType: string | null, url: string): Promise<string> => {
    try {
        const format = await fileTypeFromBuffer(bytes);
        if (format) {
            if (format.ext === 'mp4' || format.ext === 'm4b') return 'm4a';
            if (EXTENSIONS.has(format.ext)) return format.ext;
        }
    } catch {
        // Short responses may not contain enough bytes for the generic detector.
    }
    return resolveAudioDownloadExtension(contentType, url);
};
