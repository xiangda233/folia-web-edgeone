import type { SongResult } from '../../types';
import type { AudioQualityPreference } from '../../types/onlineMusic';
import { getPlaybackSourceRef } from '../../utils/appPlaybackGuards';
import { toPlayableAudioUrl } from '../../utils/appPlaybackHelpers';
import { sanitizeDownloadFileName } from '../../utils/downloadFileName';
import { triggerBlobDownload } from '../../utils/downloadBlob';
import { omni } from './omni';
import { AudioDownloadMetadataError } from './audioDownload/metadataTypes';

export { AudioDownloadMetadataError };

export type OnlineSongAudioDownloadResult =
    | { kind: 'downloaded' }
    | { kind: 'preview' }
    | { kind: 'master-unavailable' }
    | { kind: 'unavailable' }
    | { kind: 'unsupported' };

const AUDIO_MIME_EXTENSIONS: Record<string, string> = {
    'audio/aac': 'aac',
    'audio/flac': 'flac',
    'audio/x-flac': 'flac',
    'audio/mpeg': 'mp3',
    'audio/mp3': 'mp3',
    'audio/mp4': 'm4a',
    'audio/x-m4a': 'm4a',
    'audio/ogg': 'ogg',
    'audio/opus': 'opus',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/webm': 'webm',
};

const KNOWN_AUDIO_EXTENSIONS = new Set(['aac', 'flac', 'mp3', 'm4a', 'ogg', 'opus', 'wav', 'webm', 'aiff', 'wma']);

/** Picks a real container extension from the response type, then from the signed URL. */
export const resolveAudioDownloadExtension = (contentType: string | null, rawUrl: string): string => {
    const mimeType = contentType?.split(';', 1)[0]?.trim().toLowerCase();
    if (mimeType && AUDIO_MIME_EXTENSIONS[mimeType]) return AUDIO_MIME_EXTENSIONS[mimeType];
    try {
        const extension = new URL(rawUrl).pathname.split('.').pop()?.toLowerCase();
        if (extension && KNOWN_AUDIO_EXTENSIONS.has(extension)) return extension;
    } catch {
        // A response without a usable URL still downloads with the neutral extension below.
    }
    return 'audio';
};

/** Downloads the current online song using the same Omni source and quality preference as playback. */
export const downloadOnlineSongAudio = async (
    song: SongResult,
    quality: AudioQualityPreference,
): Promise<OnlineSongAudioDownloadResult> => {
    const sourceRef = getPlaybackSourceRef(song);
    if (sourceRef.kind !== 'online') return { kind: 'unsupported' };

    const source = await omni.getAudioSource(song, quality);
    if (!source?.url) return { kind: 'unavailable' };
    if (source.preview || omni.isPreviewAudioSource(source.url)) return { kind: 'preview' };

    // A lower tier can still play, but must not be silently saved as a master download.
    if (sourceRef.providerId === 'netease' && quality === 'jymaster' && source.quality !== 'jymaster') {
        return { kind: 'master-unavailable' };
    }

    const audioUrl = toPlayableAudioUrl(source.url);
    if (!audioUrl) return { kind: 'unavailable' };
    let protocol: string;
    try {
        protocol = new URL(audioUrl).protocol;
    } catch {
        return { kind: 'unavailable' };
    }
    if (!['http:', 'https:', 'blob:'].includes(protocol)) return { kind: 'unavailable' };

    // The provider supplies the signed media URL; fetch its bytes in the listener's browser so the
    // server does not store or proxy the downloaded song. Cross-origin cookies are never sent.
    const response = await fetch(audioUrl, { mode: 'cors', credentials: 'same-origin' });
    if (!response.ok) throw new Error(`Audio download failed with HTTP ${response.status}`);
    const blob = await response.blob();
    if (!blob.size) return { kind: 'unavailable' };

    const extension = resolveAudioDownloadExtension(response.headers.get('content-type') || blob.type || null, response.url || audioUrl);
    const title = song.name.trim() || `song-${String(song.id)}`;
    const fileName = `${sanitizeDownloadFileName(title, `song-${String(song.id)}`)}.${extension}`;
    const [{ loadAudioDownloadMetadata }, { embedAudioMetadata }] = await Promise.all([
        import('./audioDownload/downloadMetadata'),
        import('./audioDownload/embedAudioMetadata'),
    ]);
    const metadata = await loadAudioDownloadMetadata(song);
    const tagged = await embedAudioMetadata(blob, metadata);
    triggerBlobDownload(tagged, fileName);
    return { kind: 'downloaded' };
};
