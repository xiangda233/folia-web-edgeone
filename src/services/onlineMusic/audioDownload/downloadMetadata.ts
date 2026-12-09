import { fileTypeFromBuffer } from 'file-type/core';
import type { SongResult } from '../../../types';
import { getPlaybackSongKey } from '../../../utils/appPlaybackGuards';
import { getOriginalCoverUrl } from '../../../utils/coverUrl';
import { judgeLyricsForExport } from '../../../utils/lyrics/exportableLyrics';
import { loadOnlineLyricsState, resolveOnlineLyrics, resolveOnlineLyricsPureMusic } from '../../../utils/onlineLyricsState';
import { fetchCoverBlob } from '../../coverCache';
import { applyUserAdjustments } from '../../lyricExport/applyUserAdjustments';
import { songToExportMetadata } from '../../lyricExport/lyricCacheMetadata';
import { buildLyricFileContent } from '../../lyricExport/lyricExportFiles';
import { readCachedPlaybackLyrics } from '../cachedPlaybackLyrics';
import { omni } from '../omni';
import { getSongCoverUrl } from '../songMetadata';
import { AudioDownloadMetadataError, type AudioDownloadMetadata } from './metadataTypes';

// Download-only data stays here; AccountTab owns the button and translated status messages.
/** Keeps the listener's chosen lyrics, including imported or manually matched versions. */
const readDownloadLyrics = async (song: SongResult): Promise<string> => {
    const state = await loadOnlineLyricsState(song);
    const cached = await readCachedPlaybackLyrics(song, { refresh: false });
    let lyrics = resolveOnlineLyrics(state, cached);
    const hasChoice = state?.hasOnlineOverride || (state?.lyricsSource === 'imported' && state.importedLyrics);
    let providerPureMusic = false;
    if (!lyrics && !hasChoice) {
        const result = await omni.getLyrics(song);
        lyrics = result.lyrics;
        providerPureMusic = result.isPureMusic;
    }
    // A song that simply has no lyrics is not a download failure: instrumental tracks, empty results
    // and placeholder-only files embed nothing and still save. A failed request throws above.
    if (providerPureMusic || !lyrics || judgeLyricsForExport(lyrics, text => resolveOnlineLyricsPureMusic(state, text)) !== 'export') {
        return '';
    }
    const entry = await applyUserAdjustments({
        songKey: getPlaybackSongKey(song),
        lyrics,
        source: state?.lyricsSource === 'imported' ? 'imported' : 'online',
        song: songToExportMetadata(song),
        offsetKey: song.id,
    });
    return buildLyricFileContent(entry, 'lrc', { includeTranslation: true, includeRomanization: true });
};

/** JPEG/PNG work across tag formats; other real image formats are converted for player compatibility. */
const readDownloadCover = async (song: SongResult): Promise<AudioDownloadMetadata['cover']> => {
    const url = getOriginalCoverUrl(getSongCoverUrl(song));
    // No artwork address means the file is saved without a picture tag, not that the download failed.
    if (!url) return null;
    const blob = await fetchCoverBlob(url);
    const data = await blob.arrayBuffer();
    const detected = await fileTypeFromBuffer(new Uint8Array(data));
    if (!detected?.mime.startsWith('image/')) return null;
    if (detected.mime === 'image/jpeg' || detected.mime === 'image/png') return { data, mimeType: detected.mime };
    // Unrasterisable or unconvertible art counts as missing art; a failed fetch still throws above.
    const bitmap = await createImageBitmap(blob).catch(() => null);
    if (!bitmap) return null;
    try {
        const scale = Math.min(1, 1200 / Math.max(bitmap.width, bitmap.height));
        const canvas = new OffscreenCanvas(Math.max(1, Math.round(bitmap.width * scale)), Math.max(1, Math.round(bitmap.height * scale)));
        const context = canvas.getContext('2d');
        if (!context) return null;
        context.fillStyle = '#fff';
        context.fillRect(0, 0, canvas.width, canvas.height);
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
        const converted = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.92 });
        return { data: await converted.arrayBuffer(), mimeType: converted.type };
    } finally {
        bitmap.close();
    }
};

export const loadAudioDownloadMetadata = async (song: SongResult): Promise<AudioDownloadMetadata> => {
    const [lyrics, cover] = await Promise.all([
        readDownloadLyrics(song).catch((error: unknown) => { throw new AudioDownloadMetadataError('lyrics', { cause: error }); }),
        readDownloadCover(song).catch((error: unknown) => { throw new AudioDownloadMetadataError('cover', { cause: error }); }),
    ]);
    return { ...songToExportMetadata(song), lyrics, cover };
};
