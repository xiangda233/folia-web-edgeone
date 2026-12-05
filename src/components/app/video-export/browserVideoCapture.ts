import type { SongResult } from '../../../types';
import {
    buildDefaultVideoExportFileName,
    getSupportedVideoExportFormat,
    getVideoExportRecorderOptions,
    stopMediaStream,
} from '../../../services/electronVideoExport';

// The desktop recorder already uses MediaRecorder; only source selection and file saving differ here.
type CaptureIdentity = { handle: string };
type SelfCaptureDevices = MediaDevices & {
    setCaptureHandleConfig?: (config: { handle: string; permittedOrigins: string[] }) => void;
};
type SelfCaptureTrack = MediaStreamTrack & { getCaptureHandle?: () => CaptureIdentity | null };

export type BrowserExportErrorKey = 'unsupported' | 'wrongTab' | 'noAudio' | 'tooLarge' | 'empty' | 'interrupted';

export class BrowserExportError extends Error {
    constructor(readonly key: BrowserExportErrorKey) {
        super(key);
    }
}

export const MAX_CAPTURE_BYTES = 192 * 1024 * 1024;

export const canCaptureBrowserVideo = () => {
    const devices = navigator.mediaDevices as SelfCaptureDevices | undefined;
    return window.isSecureContext && typeof devices?.getDisplayMedia === 'function'
        && typeof devices.setCaptureHandleConfig === 'function' && typeof MediaRecorder === 'function';
};

export const matchesPlayerTab = (track: SelfCaptureTrack, identity: string) => (
    track.getSettings().displaySurface === 'browser' && track.getCaptureHandle?.()?.handle === identity
);

export const capturePlayerTab = async () => {
    if (!canCaptureBrowserVideo()) throw new BrowserExportError('unsupported');
    const devices = navigator.mediaDevices as SelfCaptureDevices;
    const identity = crypto.randomUUID();
    devices.setCaptureHandleConfig!({ handle: identity, permittedOrigins: [window.location.origin] });
    let stream: MediaStream | undefined;
    const clearIdentity = () => devices.setCaptureHandleConfig!({ handle: '', permittedOrigins: [] });
    try {
        // Invoke directly in the user's click, before any asynchronous work. The browser owns its picker.
        const options = {
            video: { frameRate: { ideal: 60, max: 60 } },
            audio: true,
            preferCurrentTab: true,
            systemAudio: 'exclude',
            surfaceSwitching: 'exclude',
            selfBrowserSurface: 'include',
            monitorTypeSurfaces: 'exclude',
        } as DisplayMediaStreamOptions;
        stream = await devices.getDisplayMedia(options);
        const video = stream.getVideoTracks()[0];
        if (!video || !matchesPlayerTab(video, identity)) throw new BrowserExportError('wrongTab');
        if (!stream.getAudioTracks().some(track => track.readyState === 'live')) {
            throw new BrowserExportError('noAudio');
        }
        const capture = stream;
        return {
            stream: capture,
            video,
            stillOwnTab: () => matchesPlayerTab(video, identity),
            release: () => { stopMediaStream(capture); clearIdentity(); },
        };
    } catch (error) {
        stopMediaStream(stream ?? null);
        clearIdentity();
        throw error;
    }
};

export const createBrowserRecorder = (stream: MediaStream, song: SongResult) => {
    const captureSize = stream.getVideoTracks()[0].getSettings();
    const width = captureSize.width ?? window.innerWidth;
    const height = captureSize.height ?? window.innerHeight;
    const preset = {
        id: 'current-tab',
        label: `${width}x${height}`,
        width, height,
        orientation: width >= height ? 'landscape' : 'portrait',
    } as const;
    const format = getSupportedVideoExportFormat();
    if (!format) throw new BrowserExportError('unsupported');
    const recorder = new MediaRecorder(stream, getVideoExportRecorderOptions(preset, format));
    const filename = buildDefaultVideoExportFileName(song, preset, format.extension).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_');
    return { recorder, filename, mimeType: format.mimeType };
};

export const downloadBrowserVideo = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = fileName;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
};
