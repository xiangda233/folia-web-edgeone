import type { SongResult } from '../../types';
import type { AudioQualityPreference } from '../../types/onlineMusic';
import { getPlaybackSourceRef } from '../../utils/appPlaybackGuards';
import { toPlayableAudioUrl } from '../../utils/appPlaybackHelpers';
import { sanitizeDownloadFileName } from '../../utils/downloadFileName';
import { triggerBlobDownload } from '../../utils/downloadBlob';
import { omni } from './omni';
import { AudioDownloadMetadataError } from './audioDownload/metadataTypes';
import { detectAudioDownloadExtension } from './audioDownload/audioFormat';
import { peekAudioStream } from './audioDownload/peekAudioStream';
import { getBrowserDownloadWorker, saveBrowserDownload } from './audioDownload/browserDownload';

export { AudioDownloadMetadataError };
export { resolveAudioDownloadExtension } from './audioDownload/audioFormat';

export type OnlineSongAudioDownloadResult =
    | { kind: 'downloaded' }
    | { kind: 'preview' }
    | { kind: 'master-unavailable' }
    | { kind: 'unavailable' }
    | { kind: 'unsupported' };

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
    if (!response.body) return { kind: 'unavailable' };
    const { prefix, stream } = await peekAudioStream(response.body);
    if (!prefix.length) { await stream.cancel(); return { kind: 'unavailable' }; }
    const extension = await detectAudioDownloadExtension(prefix, response.headers.get('content-type'), response.url || audioUrl);
    const title = song.name.trim() || `song-${String(song.id)}`;
    const fileName = `${sanitizeDownloadFileName(title, `song-${String(song.id)}`)}.${extension}`;
    try {
        const { loadAudioDownloadMetadata } = await import('./audioDownload/downloadMetadata');
        const metadata = await loadAudioDownloadMetadata(song);
        const worker = ['mp3', 'flac'].includes(extension) ? await getBrowserDownloadWorker() : null;
        if (worker) {
            const { streamAudioMetadata } = await import('./audioDownload/streamAudioMetadata');
            const tagged = await streamAudioMetadata(stream, metadata);
            // The streaming parser independently verifies the container before handing it off.
            await saveBrowserDownload(worker, tagged.stream, fileName.replace(/\.[^.]+$/, `.${tagged.extension}`), tagged.mimeType);
        } else {
            const { embedAudioMetadata } = await import('./audioDownload/embedAudioMetadata');
            const blob = await new Response(stream, { headers: { 'Content-Type': response.headers.get('content-type') || 'application/octet-stream' } }).blob();
            const tagged = await embedAudioMetadata(blob, metadata);
            triggerBlobDownload(tagged, fileName);
        }
        return { kind: 'downloaded' };
    } catch (error) {
        // An unconsumed response must not keep downloading after metadata or worker setup fails.
        if (!stream.locked) await stream.cancel(error).catch(() => {});
        throw error;
    }
};
