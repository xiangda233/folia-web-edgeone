import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CustomSelect } from '../../components/shared/CustomSelect';
import BravaisCollection from '../../library/suites/bravais/BravaisCollection';
import LibrarySuiteStageSlot from '../../library/app/LibrarySuiteStageSlot';
import { resolveLibraryStage } from '../../library/registry';
import type { LibraryDeclaredActions, LibraryNavigationContext } from '../../library/core/suite/suite.contract';
import type { LibraryPlaybackPort } from '../../library/core/shared/ports.contract';
import type { OnlineGridViewCollectionDescriptor } from '../../library/core/collection/collection.contract';
import { collectionKey } from '../../library/core/collection/collectionIdentity';
import type { SongResult, Theme } from '../../types';
import type { CollectionResource, CollectionResourceSnapshot } from '../../library/core/shared/resource.contract';
import type { ProviderCollection } from '../../types/onlineMusic';
import { registerGuestTracks, isGuest } from './access';
import config from './public-playlists.json';
import { loadGuestCollection } from './loadGuestCollection';

// Hosts the read-only guest playlist using the original library surface and reload control.

type Entry = { providerId: string; id: string | number; name: string; coverUrl?: string };
const entries: Entry[] = config.playlists;
const noop = () => {};
const actions: LibraryDeclaredActions = { actions: ['play', 'play-scope', 'shuffle-scope', 'reload'], extraActions: [] };
const stage = resolveLibraryStage('bravais');
type Props = {
    theme: Theme; isDaylight: boolean; isInteractive: boolean;
    onPlay: (song: SongResult, queue: SongResult[]) => void;
    onPlayAll: (songs: SongResult[]) => void;
    onShuffle: (songs: SongResult[]) => void;
    onToggle: () => void;
    onEnterPlayer: () => void;
    onOpenLattice: () => void;
};
export default function GuestCollection({ theme, isDaylight, isInteractive, onPlay, onPlayAll, onShuffle, onToggle, onEnterPlayer, onOpenLattice }: Props) {
    const { t } = useTranslation();
    const [index, setIndex] = useState(0);
    const [attempt, retry] = useState(0);
    const entry = entries[index];
    const [snapshot, setSnapshot] = useState<CollectionResourceSnapshot | null>(null);
    const loadingRef = useRef(false);
    const loadFailedMessage = t('failure.noteRetryLater');
    const reload = useCallback(() => {
        if (loadingRef.current) return;
        loadingRef.current = true;
        retry(n => n + 1);
    }, []);
    useEffect(() => {
        if (!entry) return;
        const controller = new AbortController();
        loadingRef.current = true;
        const key = 'guest:' + entry.providerId + ':' + entry.id;
        const initial: CollectionResourceSnapshot = {
            key, kind: 'online', revision: key, status: 'loading', tracks: [], error: null,
            sync: { status: 'none' }, detail: null, hint: 'urgent', generation: attempt,
        };
        setSnapshot(previous => previous?.key === key
            ? { ...initial, tracks: previous.tracks, detail: previous.detail, tracksWhole: previous.tracksWhole }
            : initial);
        void (async () => {
            try {
                const collection: ProviderCollection = { ...entry, type: 'playlist' };
                const { detail, tracks } = await loadGuestCollection(collection, controller.signal);
                if (controller.signal.aborted || !isGuest()) return;
                registerGuestTracks(tracks);
                console.info('[GuestCollection] Loaded', { providerId: entry.providerId, tracks: tracks.length });
                setSnapshot({ ...initial, status: 'ready', tracks, tracksWhole: true,
                    detail: { ...collection, ...detail, name: config.welcomeText, description: undefined, isOwned: false, isLiked: false, creator: undefined } });
            } catch (error) {
                if (!controller.signal.aborted && isGuest()) setSnapshot(previous => ({
                    ...(previous?.key === key ? previous : initial), status: 'error',
                    error: { kind: 'generic', message: loadFailedMessage, cause: error },
                }));
            } finally {
                if (!controller.signal.aborted) loadingRef.current = false;
            }
        })();
        return () => { controller.abort(); };
    }, [entry, attempt, loadFailedMessage]);

    const resource = useMemo<CollectionResource | null>(() => snapshot ? ({
        key: snapshot.key, kind: 'online', getSnapshot: () => snapshot, subscribe: () => noop,
        ensure: noop, reload, resumeSync: noop, canReuse: () => false,
        pause: noop, dispose: noop, removeTracks: async () => {}, removeAt: () => false,
        replaceTrackAt: () => false, replaceAll: async () => false,
    }) : null, [snapshot, reload]);
    const collection = useMemo<OnlineGridViewCollectionDescriptor | undefined>(() => entry ? {
        ...entry, source: 'online', type: 'playlist', isOwned: false,
        name: config.welcomeText,
        coverUrl: snapshot?.detail?.coverUrl || entry.coverUrl,
        trackCount: snapshot?.detail?.trackCount ?? snapshot?.tracks.length,
    } : undefined, [entry, snapshot]);
    const navigation = useMemo<LibraryNavigationContext>(() => ({
        depth: 1, origin: 'home', activeType: 'playlist',
        trail: collection ? [{ key: collectionKey(collection), name: collection.name, type: 'playlist' }] : [],
    }), [collection]);
    const playback = useMemo<LibraryPlaybackPort>(() => ({
        playTrack: onPlay, playAll: (songs, options) => options?.shuffle ? onShuffle(songs) : onPlayAll(songs),
        enqueueTrack: noop, enqueueAll: noop, togglePlayback: onToggle,
    }), [onPlay, onPlayAll, onShuffle, onToggle]);
    return (
        <div className="absolute inset-0 flex flex-col">
            {entries.length > 1 && <div
                data-guest-toolbar=""
                inert={!isInteractive}
                className="relative z-10 flex shrink-0 flex-wrap items-center justify-center gap-2 bg-[var(--bg-color)] px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-[var(--text-primary)] sm:justify-end sm:px-6 [@media(pointer:coarse)]:pr-20"
            >
                <CustomSelect ariaLabel={t('libraryBravais.kind.playlist')} value={String(index)}
                    onChange={value => { setSnapshot(null); setIndex(Number(value)); }}
                    options={entries.map((item, i) => ({ value: String(i), label: item.name }))}
                    theme={theme} isDaylight={isDaylight} />
            </div>}
            <div className="relative min-h-0 flex-1 [contain:layout]" data-guest-stage="">
                {collection && <React.Suspense fallback={null}>
                    <LibrarySuiteStageSlot stage={stage} theme={theme} isDaylight={isDaylight}
                        isInteractive={isInteractive} navigation={navigation}
                        onTogglePlayback={onToggle} onEnterPlaybackView={onEnterPlayer} onOpenLattice={onOpenLattice} />
                    <BravaisCollection key={collectionKey(collection)} collection={collection}
                        resource={resource} playback={playback} mutations={null} localSongs={[]}
                        theme={theme} isDaylight={isDaylight} isInteractive={isInteractive}
                        onBack={noop} onDone={noop} onOpenAlbum={noop} onOpenArtist={noop}
                        declaredActions={actions} />
                </React.Suspense>}
            </div>
        </div>
    );
}
