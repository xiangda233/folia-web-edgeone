import { createContext, useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import { useTranslation } from 'react-i18next';
import { installVideoExportCursorGuard } from '../../../services/electronVideoExport';
import { isExternalRoute } from '../../../services/onlineMusic/externalPlayback';
import { isHifiRoute } from '../../../services/hifi/hifiPlayback';
import { useAppChromeStore } from '../../../stores/useAppChromeStore';
import { setIsPanelOpen, useAppViewStore } from '../../../stores/useAppViewStore';
import { usePlaybackStore } from '../../../stores/usePlaybackStore';
import { closeSettings } from '../../../stores/useSettingsModalStore';
import { setStatusMessage } from '../../../stores/useStatusMessageStore';
import { currentTime } from '../../../stores/motionSignals';
import { getPlaybackSongKey } from '../../../utils/appPlaybackGuards';
import type { VideoExportStartMode } from '../../../types/videoExport';
import { BrowserExportError, canCaptureBrowserVideo, capturePlayerTab, createBrowserRecorder, downloadBrowserVideo, MAX_CAPTURE_BYTES } from './browserVideoCapture';

// Browser counterpart to useElectronVideoExportController: record the real lyrics view with its audio clock.
type Options = {
    isElectronWindow: boolean;
    audioRef: RefObject<HTMLAudioElement | null>;
    navigateToPlayer: () => void;
    pausePlayback: () => void;
    resumePlayback: () => Promise<void>;
};

export const useBrowserVideoExport = ({ isElectronWindow, audioRef, navigateToPlayer, pausePlayback, resumePlayback }: Options) => {
    const { t } = useTranslation();
    const [busy, setBusy] = useState(false);
    const task = useRef<AbortController | null>(null);
    useEffect(() => () => task.current?.abort(), []);
    const start = useCallback(async (mode: VideoExportStartMode) => {
        if (isElectronWindow || task.current) return;
        const audio = audioRef.current;
        const song = usePlaybackStore.getState().currentSong;
        const source = audio?.currentSrc;
        if (!audio || !song || !source || isExternalRoute() || isHifiRoute()) {
            setStatusMessage({ type: 'error', text: t('export.noRecordableContent') });
            return;
        }
        const songKey = getPlaybackSongKey(song);
        const owner = new AbortController();
        task.current = owner;
        setBusy(true);
        let capture: Awaited<ReturnType<typeof capturePlayerTab>> | undefined;
        let cleanupPlayback: (() => void) | undefined;
        let stopRecorder: (() => void) | undefined;
        let unsubscribe: (() => void) | undefined;
        let unsubscribeView: (() => void) | undefined;
        let restored = false;
        let failure: BrowserExportError | undefined;
        try {
            capture = await capturePlayerTab();
            if (owner.signal.aborted) return;
            const current = () => {
                const now = usePlaybackStore.getState().currentSong;
                return now !== null && getPlaybackSongKey(now) === songKey
                    && audioRef.current === audio && audio.currentSrc === source;
            };
            if (!current() || capture.video.readyState !== 'live') throw new BrowserExportError('interrupted');
            const wasPaused = audio.paused;
            const previousTime = audio.currentTime;
            const previousLoop = audio.loop;
            const chrome = useAppChromeStore.getState();
            const removeCursorGuard = installVideoExportCursorGuard();
            cleanupPlayback = () => {
                restored = true;
                removeCursorGuard();
                chrome.setIsPlayerChromeHidden(chrome.isPlayerChromeHidden);
                audio.loop = previousLoop;
                if (current() && wasPaused) {
                    pausePlayback();
                    audio.currentTime = previousTime;
                    currentTime.set(previousTime);
                } else if (current() && audio.paused && !audio.ended) {
                    void resumePlayback().catch(() => {});
                }
            };
            closeSettings();
            navigateToPlayer();
            setIsPanelOpen(false);
            unsubscribeView = useAppViewStore.subscribe(state => { if (state.view !== 'player') owner.abort(); });
            chrome.setIsPlayerChromeHidden(true);
            pausePlayback();
            if (mode === 'from-start') {
                audio.currentTime = 0;
                currentTime.set(0);
            }
            audio.loop = false;
            // Give the actual player view time to mount, and settings time to animate out.
            await new Promise<void>(resolve => window.setTimeout(resolve, 550));
            if (owner.signal.aborted) return;
            if (!current() || !capture.stillOwnTab() || capture.video.readyState !== 'live') {
                throw new BrowserExportError('interrupted');
            }
            const handle = capture;
            const { recorder, filename, mimeType } = createBrowserRecorder(handle.stream, song);
            stopRecorder = () => { if (recorder.state !== 'inactive') recorder.stop(); };
            const stop = stopRecorder;
            const chunks: Blob[] = [];
            let total = 0;
            const stopped = new Promise<void>(resolve => {
                recorder.onstop = () => resolve();
                recorder.onerror = () => { failure = new BrowserExportError('interrupted'); stop(); resolve(); };
                recorder.ondataavailable = ({ data }) => {
                    if (!data.size || owner.signal.aborted || failure) return;
                    total += data.size;
                    if (total > MAX_CAPTURE_BYTES) {
                        failure = new BrowserExportError('tooLarge');
                        stop();
                        return;
                    }
                    chunks.push(data);
                };
            });
            handle.video.addEventListener('ended', stop, { once: true, signal: owner.signal });
            const stopIfWrongTab = () => {
                if (handle.video.readyState === 'live' && !handle.stillOwnTab()) {
                    failure = new BrowserExportError('wrongTab');
                    stop();
                }
            };
            handle.video.addEventListener('capturehandlechange', stopIfWrongTab, { signal: owner.signal });
            audio.addEventListener('ended', stop, { capture: true, once: true, signal: owner.signal });
            audio.addEventListener('emptied', stop, { once: true, signal: owner.signal });
            owner.signal.addEventListener('abort', stop, { once: true });
            unsubscribe = usePlaybackStore.subscribe(() => { if (!current()) stop(); });
            window.addEventListener('keydown', event => {
                if (event.key !== 'Escape') return;
                event.preventDefault();
                event.stopImmediatePropagation();
                owner.abort();
            }, { capture: true, signal: owner.signal });
            recorder.start(1000);
            // Don't wait for media buffering before responding to browser Stop Sharing or Escape.
            void resumePlayback().catch(() => {
                if (recorder.state === 'inactive' || owner.signal.aborted) return;
                failure = new BrowserExportError('interrupted');
                stop();
            });
            await stopped;
            if (owner.signal.aborted) return;
            if (failure) throw failure;
            if (!total) throw new BrowserExportError('empty');
            // Restore capture/UI first so the download's notification never appears in the video.
            cleanupPlayback();
            downloadBrowserVideo(new Blob(chunks, { type: recorder.mimeType || mimeType }), filename);
            setStatusMessage({ type: 'success', text: t('webVideoExport.downloaded') });
        } catch (error) {
            if (owner.signal.aborted) return;
            if (error instanceof DOMException && error.name === 'NotAllowedError') {
                setStatusMessage({ type: 'info', text: t('webVideoExport.notShared') });
            } else {
                const key = error instanceof BrowserExportError ? error.key : 'interrupted';
                setStatusMessage({ type: 'error', text: t(`webVideoExport.${key}`) });
            }
        } finally {
            stopRecorder?.();
            owner.abort();
            unsubscribe?.();
            unsubscribeView?.();
            capture?.release();
            if (!restored) cleanupPlayback?.();
            task.current = null;
            setBusy(false);
        }
    }, [audioRef, isElectronWindow, navigateToPlayer, pausePlayback, resumePlayback, t]);
    return { start, busy, supported: !isElectronWindow && canCaptureBrowserVideo() };
};

export const BrowserVideoExportContext = createContext<ReturnType<typeof useBrowserVideoExport> | null>(null);
