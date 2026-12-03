import { omni } from '../../services/onlineMusic/omni';
import { sourceRegistered } from '../../services/onlineMusic/sourceReadiness';
import { autoRetryDelaysMs, onlineFailureOf } from '../../services/onlineMusic/failure/onlineFailureCase';
import { errorFields } from '../../utils/errorText';
import type { ProviderCollection } from '../../types/onlineMusic';
import type { SongResult } from '../../types';
import { isGuest } from './access';

// Reads a public playlist with bounded retries of only the failed request.

const assertActive = (signal: AbortSignal) => {
    if (signal.aborted || !isGuest()) throw new DOMException('Guest collection load cancelled', 'AbortError');
};

const waitForRetry = (ms: number, signal: AbortSignal): Promise<void> => new Promise(resolve => {
    if (signal.aborted) { resolve(); return; }
    const finish = () => {
        clearTimeout(timer);
        signal.removeEventListener('abort', finish);
        resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
});

const readWithRetry = async <T>(
    collection: ProviderCollection,
    stage: 'detail' | 'tracks',
    signal: AbortSignal,
    read: () => Promise<T>,
): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
        assertActive(signal);
        try {
            const result = await read();
            assertActive(signal);
            return result;
        } catch (error) {
            assertActive(signal);
            const failure = onlineFailureOf({ operation: 'collection', providerId: collection.providerId }, { error });
            const transient = failure.case === 'unknown' && (failure.facts.httpStatus ?? 0) >= 500
                ? { ...failure, case: 'unreachable' as const } : failure;
            const delay = autoRetryDelaysMs(transient).at(attempt);
            // Keep the stage and original stack, without serializing provider response objects or credentials.
            console.warn('[GuestCollection] Read failed', {
                providerId: collection.providerId, stage, attempt: attempt + 1,
                httpStatus: failure.facts.httpStatus, retryInMs: delay ?? null, ...errorFields(error),
            });
            if (delay === undefined) throw error;
            await waitForRetry(delay, signal);
        }
    }
};

export const loadGuestCollection = async (collection: ProviderCollection, signal: AbortSignal) => {
    await sourceRegistered(collection.providerId);
    assertActive(signal);
    const detail = await readWithRetry(collection, 'detail', signal, () => omni.getCollectionDetail(collection));
    const resolvedCollection = detail ?? collection;
    const tracks: SongResult[] = [];
    let offset = 0;
    for (let page = 0; page < 100; page++) {
        const result = await readWithRetry(collection, 'tracks', signal, () => (
            omni.getCollectionTracks(resolvedCollection, { limit: 100, offset })
        ));
        tracks.push(...result.items);
        if (!result.hasMore) {
            // Only a shortfall is truncation: a saved count below what was read is a stale description.
            const expected = typeof result.total === 'number' && result.total > 0 ? result.total : resolvedCollection.trackCount;
            if (expected !== undefined && tracks.length < expected) {
                throw new Error('Incomplete playlist');
            }
            return { detail, tracks };
        }
        if (result.nextOffset <= offset) throw new Error('Invalid pagination');
        offset = result.nextOffset;
    }
    throw new Error('Playlist exceeds limit');
};
