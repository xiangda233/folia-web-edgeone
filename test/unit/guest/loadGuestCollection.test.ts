import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadGuestCollection } from '@/extensions/guest/loadGuestCollection';
import { omni } from '@/services/onlineMusic/omni';
import { isGuest } from '@/extensions/guest/access';
import { noteOnlineFailure } from '@/services/onlineMusic/failure/onlineFailureCase';
import { OnlineRequestTimeout } from '@/services/onlineMusic/failure/onlineRequestLimit';
import { OnlineProviderError, type ProviderCollection } from '@/types/onlineMusic';
import type { UnifiedSong } from '@/types';

// Exercises cold-start failures, bounded retries and cancellation of public playlist reads.

vi.mock('@/services/onlineMusic/omni', () => ({ omni: { getCollectionDetail: vi.fn(), getCollectionTracks: vi.fn() } }));
vi.mock('@/services/onlineMusic/sourceReadiness', () => ({ sourceRegistered: vi.fn(async () => {}) }));
vi.mock('@/extensions/guest/access', () => ({ isGuest: vi.fn() }));

const collection: ProviderCollection = { providerId: 'fixture', type: 'playlist', id: '1', name: 'Playlist' };
const song = (id: string): UnifiedSong => ({
    id, name: id, artists: [], album: { id: '', name: '' }, durationMs: 1,
    sourceRef: { kind: 'online', providerId: 'fixture', mediaId: id },
});
const page = (id = 'one') => ({ items: [song(id)], hasMore: false, nextOffset: 1 });

beforeEach(() => {
    vi.resetAllMocks();
    vi.useFakeTimers();
    vi.mocked(isGuest).mockReturnValue(true);
    vi.mocked(omni.getCollectionDetail).mockResolvedValue(collection);
    vi.mocked(omni.getCollectionTracks).mockResolvedValue(page());
    vi.spyOn(console, 'warn').mockImplementation(() => {});
});

afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
});

describe('guest playlist load recovery', () => {
    it('passes resolved details to pagination and rejects a truncated final result', async () => {
        const detail = { ...collection, trackCount: 111 };
        vi.mocked(omni.getCollectionDetail).mockResolvedValueOnce(detail);
        vi.mocked(omni.getCollectionTracks).mockResolvedValueOnce({
            items: Array.from({ length: 99 }, (_, index) => song(String(index))), hasMore: false, nextOffset: 99,
        });
        await expect(loadGuestCollection(collection, new AbortController().signal)).rejects.toThrow('Incomplete playlist');
        expect(omni.getCollectionTracks).toHaveBeenCalledWith(detail, { limit: 100, offset: 0 });
    });

    it('collects all 111 songs across two complete pages', async () => {
        vi.mocked(omni.getCollectionDetail).mockResolvedValueOnce({ ...collection, trackCount: 111 });
        const tracks = Array.from({ length: 111 }, (_, index) => song(String(index)));
        vi.mocked(omni.getCollectionTracks)
            .mockResolvedValueOnce({ items: tracks.slice(0, 100), total: 111, hasMore: true, nextOffset: 100 })
            .mockResolvedValueOnce({ items: tracks.slice(100), total: 111, hasMore: false, nextOffset: 111 });
        await expect(loadGuestCollection(collection, new AbortController().signal)).resolves.toMatchObject({ tracks });
        expect(omni.getCollectionTracks).toHaveBeenCalledTimes(2);
    });

    it('accepts a saved count below the songs actually read', async () => {
        vi.mocked(omni.getCollectionDetail).mockResolvedValueOnce({ ...collection, trackCount: 100 });
        const tracks = Array.from({ length: 111 }, (_, index) => song(String(index)));
        vi.mocked(omni.getCollectionTracks)
            .mockResolvedValueOnce({ items: tracks.slice(0, 100), total: 111, hasMore: true, nextOffset: 100 })
            .mockResolvedValueOnce({ items: tracks.slice(100), total: 111, hasMore: false, nextOffset: 111 });
        await expect(loadGuestCollection(collection, new AbortController().signal)).resolves.toMatchObject({ tracks });
    });

    it('recovers from a transient detail failure without a page refresh', async () => {
        vi.mocked(omni.getCollectionDetail).mockRejectedValueOnce(new OnlineProviderError('network', 'Offline'));
        const pending = loadGuestCollection(collection, new AbortController().signal);
        await vi.advanceTimersByTimeAsync(999);
        expect(omni.getCollectionDetail).toHaveBeenCalledTimes(1);
        await vi.advanceTimersByTimeAsync(1);
        await expect(pending).resolves.toMatchObject({ detail: collection, tracks: [song('one')] });
        expect(omni.getCollectionDetail).toHaveBeenCalledTimes(2);
    });

    it('retries only the failed page and does not append duplicate tracks', async () => {
        vi.mocked(omni.getCollectionTracks)
            .mockResolvedValueOnce({ items: [song('one')], hasMore: true, nextOffset: 100 })
            .mockRejectedValueOnce(new OnlineProviderError('unavailable', 'Gateway unavailable', 'fixture', undefined, 502))
            .mockResolvedValueOnce({ items: [song('two')], hasMore: false, nextOffset: 101 });
        const pending = loadGuestCollection(collection, new AbortController().signal);
        await vi.advanceTimersByTimeAsync(1000);
        await expect(pending).resolves.toMatchObject({ tracks: [song('one'), song('two')] });
        expect(omni.getCollectionDetail).toHaveBeenCalledTimes(1);
        expect(vi.mocked(omni.getCollectionTracks).mock.calls.map(call => call[1].offset)).toEqual([0, 100, 100]);
    });

    it('also retries an unclassified gateway error with an HTTP 5xx status', async () => {
        const error = new Error('Non-JSON gateway response');
        noteOnlineFailure(error, { case: 'unknown', httpStatus: 503 });
        vi.mocked(omni.getCollectionDetail).mockRejectedValueOnce(error);
        const pending = loadGuestCollection(collection, new AbortController().signal);
        await vi.advanceTimersByTimeAsync(1000);
        await expect(pending).resolves.toMatchObject({ tracks: [song('one')] });
        expect(omni.getCollectionDetail).toHaveBeenCalledTimes(2);
    });

    it('stops after two retries for a continuing network failure', async () => {
        const error = new OnlineProviderError('network', 'Offline');
        vi.mocked(omni.getCollectionDetail).mockRejectedValue(error);
        const outcome = loadGuestCollection(collection, new AbortController().signal).catch(failure => failure as unknown);
        await vi.runAllTimersAsync();
        expect(await outcome).toBe(error);
        expect(omni.getCollectionDetail).toHaveBeenCalledTimes(3);
        expect(omni.getCollectionTracks).not.toHaveBeenCalled();
        expect(vi.getTimerCount()).toBe(0);
    });

    it.each([
        new OnlineRequestTimeout(60_000),
        new OnlineProviderError('network', 'Source timed out', 'fixture', { timedOut: true }),
    ])('retries a timed-out request only once (%s)', async error => {
        vi.mocked(omni.getCollectionDetail).mockRejectedValue(error);
        const outcome = loadGuestCollection(collection, new AbortController().signal).catch(failure => failure as unknown);
        await vi.runAllTimersAsync();
        expect(await outcome).toBe(error);
        expect(omni.getCollectionDetail).toHaveBeenCalledTimes(2);
    });

    it.each([401, 403, 404, 429])('does not automatically retry HTTP %i', async status => {
        const error = new OnlineProviderError('unavailable', 'Request refused', 'fixture', undefined, status);
        vi.mocked(omni.getCollectionDetail).mockRejectedValue(error);
        await expect(loadGuestCollection(collection, new AbortController().signal)).rejects.toBe(error);
        expect(omni.getCollectionDetail).toHaveBeenCalledTimes(1);
        expect(vi.getTimerCount()).toBe(0);
    });

    it('cancels a waiting retry and releases its timer', async () => {
        vi.mocked(omni.getCollectionDetail).mockRejectedValue(new OnlineProviderError('network', 'Offline'));
        const controller = new AbortController();
        const outcome = loadGuestCollection(collection, controller.signal).catch(error => error as unknown);
        await vi.advanceTimersByTimeAsync(0);
        expect(vi.getTimerCount()).toBe(1);
        controller.abort();
        expect(await outcome).toMatchObject({ name: 'AbortError' });
        expect(vi.getTimerCount()).toBe(0);
        await vi.runAllTimersAsync();
        expect(omni.getCollectionDetail).toHaveBeenCalledTimes(1);
    });

    it('ignores an in-flight result when the listener signs in', async () => {
        let finish!: (value: ProviderCollection) => void;
        vi.mocked(omni.getCollectionDetail).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
        const outcome = loadGuestCollection(collection, new AbortController().signal).catch(error => error as unknown);
        await vi.advanceTimersByTimeAsync(0);
        vi.mocked(isGuest).mockReturnValue(false);
        finish(collection);
        expect(await outcome).toMatchObject({ name: 'AbortError' });
        expect(omni.getCollectionTracks).not.toHaveBeenCalled();
    });

    it('stops invalid pagination without retrying or looping', async () => {
        vi.mocked(omni.getCollectionTracks).mockResolvedValue({ items: [], hasMore: true, nextOffset: 0 });
        await expect(loadGuestCollection(collection, new AbortController().signal)).rejects.toThrow('Invalid pagination');
        expect(omni.getCollectionTracks).toHaveBeenCalledTimes(1);
    });
});
