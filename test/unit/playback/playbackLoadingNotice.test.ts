import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { watchPlaybackLoading } from '@/components/app/playback/start/playbackLoadingNotice';
import { beginStatusLoading, dropWaitingStatusLoaders, STATUS_LOADING_DELAY_MS, useStatusMessageStore } from '@/stores/useStatusMessageStore';

// Media lifecycle fixtures distinguish a ready address and lyrics from actual playback.
const source = 'https://example.test/audio';
const deck = () => Object.assign(new EventTarget(), { src: source, paused: true, readyState: 0, currentTime: 0,
    error: null as { code: number } | null, getAttribute(name: string) { return name === 'src' ? this.src : null; } });
const loading = () => {
    const message = beginStatusLoading('loading', { channel: 'playback-load' });
    vi.advanceTimersByTime(STATUS_LOADING_DELAY_MS);
    return message;
};
beforeEach(() => { vi.useFakeTimers(); useStatusMessageStore.setState({ message: null, entries: [] }); });
afterEach(() => { dropWaitingStatusLoaders(); vi.useRealTimers(); });

describe('playback loading feedback', () => {
    it('waits through metadata, canplay and buffering until the target actually plays', () => {
        const audio = deck();
        const dispose = watchPlaybackLoading(loading(), audio as unknown as HTMLAudioElement, source, () => true, 'loaded', 'failed');
        for (const event of ['loadedmetadata', 'canplay', 'waiting', 'stalled']) audio.dispatchEvent(new Event(event));
        expect(useStatusMessageStore.getState().message?.activity).toBe('loading');
        expect(dispose.pending()).toBe(true);
        audio.paused = false; audio.readyState = 4;
        audio.dispatchEvent(new Event('playing'));
        expect(useStatusMessageStore.getState().message).toMatchObject({ type: 'success', text: 'loaded' });
        expect(dispose.pending()).toBe(false);
        dispose();
        expect(useStatusMessageStore.getState().message?.type).toBe('success');
    });

    it('does not count another deck source as ready and cancels an overtaken play', () => {
        const audio = deck();
        audio.src = 'https://example.test/previous';
        let current = true;
        watchPlaybackLoading(loading(), audio as unknown as HTMLAudioElement, source, () => current, 'loaded', 'failed');
        audio.dispatchEvent(new Event('playing'));
        expect(useStatusMessageStore.getState().message?.activity).toBe('loading');
        current = false; audio.src = source;
        audio.paused = false; audio.readyState = 4;
        audio.dispatchEvent(new Event('playing'));
        expect(useStatusMessageStore.getState().message).toBeNull();
    });

    it('shows a failure rather than success on decode/network errors, and releases cancelled listeners', () => {
        const audio = deck();
        watchPlaybackLoading(loading(), audio as unknown as HTMLAudioElement, source, () => true, 'loaded', 'failed');
        audio.error = { code: 3 };
        audio.dispatchEvent(new Event('error'));
        expect(useStatusMessageStore.getState().message).toMatchObject({ type: 'error', text: 'failed' });
        useStatusMessageStore.setState({ message: null, entries: [] });
        audio.error = null;
        const remove = vi.spyOn(audio, 'removeEventListener');
        const dispose = watchPlaybackLoading(loading(), audio as unknown as HTMLAudioElement, source, () => true, 'loaded', 'failed');
        dispose();
        expect(remove).toHaveBeenCalledTimes(3);
        audio.dispatchEvent(new Event('playing'));
        expect(useStatusMessageStore.getState().message).toBeNull();
    });
});
