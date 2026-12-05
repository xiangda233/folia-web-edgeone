import { afterEach, describe, expect, it, vi } from 'vitest';
import { capturePlayerTab } from '../../../src/components/app/video-export/browserVideoCapture';

const setup = (mode: 'current' | 'other' | 'silent' | 'monitor' | 'denied') => {
    let handle = '';
    const setCaptureHandleConfig = vi.fn(({ handle: next }: { handle: string }) => { handle = next; });
    const video = {
        getSettings: () => ({ displaySurface: mode === 'monitor' ? 'monitor' : 'browser' }),
        getCaptureHandle: () => ({ handle: mode === 'other' ? 'another-tab' : handle }),
        stop: vi.fn(),
    };
    const audio = { readyState: 'live', stop: vi.fn() };
    const audioTracks = mode === 'silent' ? [] : [audio];
    const stream = { getTracks: () => [video, ...audioTracks], getVideoTracks: () => [video], getAudioTracks: () => audioTracks };
    const getDisplayMedia = mode === 'denied'
        ? vi.fn().mockRejectedValue(new DOMException('denied', 'NotAllowedError'))
        : vi.fn().mockResolvedValue(stream);
    vi.stubGlobal('window', { isSecureContext: true, location: { origin: 'https://example.test' } });
    vi.stubGlobal('navigator', { mediaDevices: { getDisplayMedia, setCaptureHandleConfig } });
    vi.stubGlobal('MediaRecorder', function MediaRecorder() {});
    return { setCaptureHandleConfig, getDisplayMedia, video, audio };
};

afterEach(() => vi.unstubAllGlobals());

describe('browser video tab capture', () => {
    it('allows only same-tab capture with audio and releases all tracks', async () => {
        const output = setup('current');
        const capture = await capturePlayerTab();
        expect(capture.stillOwnTab()).toBe(true);
        expect(output.getDisplayMedia).toHaveBeenCalledWith(expect.objectContaining({
            audio: true, preferCurrentTab: true, systemAudio: 'exclude', surfaceSwitching: 'exclude',
        }));
        expect(output.setCaptureHandleConfig).toHaveBeenNthCalledWith(1, {
            handle: expect.any(String), permittedOrigins: ['https://example.test'],
        });
        capture.release();
        expect(output.video.stop).toHaveBeenCalledOnce();
        expect(output.audio.stop).toHaveBeenCalledOnce();
        expect(output.setCaptureHandleConfig).toHaveBeenLastCalledWith({ handle: '', permittedOrigins: [] });
    });

    it.each([['other', 'wrongTab'], ['monitor', 'wrongTab'], ['silent', 'noAudio']] as const)(
        'rejects %s and stops capture before recording',
        async (mode, key) => {
            const output = setup(mode);
            await expect(capturePlayerTab()).rejects.toMatchObject({ key });
            expect(output.video.stop).toHaveBeenCalledOnce();
            expect(output.setCaptureHandleConfig).toHaveBeenLastCalledWith({ handle: '', permittedOrigins: [] });
        },
    );

    it('clears the tab identity if permission is denied', async () => {
        const output = setup('denied');
        await expect(capturePlayerTab()).rejects.toHaveProperty('name', 'NotAllowedError');
        expect(output.setCaptureHandleConfig).toHaveBeenLastCalledWith({ handle: '', permittedOrigins: [] });
    });
});
