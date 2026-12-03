import React, { useEffect, useMemo, useState } from 'react';
import { Shuffle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import BravaisCollection from '../../library/suites/bravais/BravaisCollection';
import LibrarySuiteStageSlot from '../../library/app/LibrarySuiteStageSlot';
import { resolveLibraryStage } from '../../library/registry';
import type { LibraryDeclaredActions, LibraryNavigationContext } from '../../library/core/suite/suite.contract';
import type { LibraryPlaybackPort } from '../../library/core/shared/ports.contract';
import type { OnlineGridViewCollectionDescriptor } from '../../library/core/collection/collection.contract';
import { collectionKey } from '../../library/core/collection/collectionIdentity';
import { openLoginWindow } from '../../components/login/loginWindowStore';
import { omni } from '../../services/onlineMusic/omni';
import { sourceRegistered } from '../../services/onlineMusic/sourceReadiness';
import type { SongResult, Theme } from '../../types';
import type { CollectionResource, CollectionResourceSnapshot } from '../../library/core/shared/resource.contract';
import type { ProviderCollection } from '../../types/onlineMusic';
import { registerGuestTracks, isGuest } from './access';
import config from './public-playlists.json';
import GuestSubtitleSettings from './GuestSubtitleSettings';

type Entry = { providerId: string; id: string | number; name: string; coverUrl?: string };
const entries: Entry[] = config.playlists;
const noop = () => {};
const actions: LibraryDeclaredActions = { actions: ['play', 'play-scope', 'shuffle-scope'], extraActions: [] };
const stage = resolveLibraryStage('bravais');
type Props = {
    theme: Theme; isDaylight: boolean; isInteractive: boolean;
    onPlay: (song: SongResult, queue: SongResult[]) => void;
    onPlayAll: (songs: SongResult[]) => void;
    onShuffle: (songs: SongResult[]) => void;
    onArrivalShuffle: (songs: SongResult[]) => void;
    onToggle: () => void;
    onEnterPlayer: () => void;
};
export default function GuestCollection({ theme, isDaylight, isInteractive, onPlay, onPlayAll, onShuffle, onArrivalShuffle, onToggle, onEnterPlayer }: Props) {
    const { t } = useTranslation();
    const [index, setIndex] = useState(0);
    const [attempt, retry] = useState(0);
    const entry = entries[index];
    const [snapshot, setSnapshot] = useState<CollectionResourceSnapshot | null>(null);
    useEffect(() => {
        if (!entry) return;
        let cancelled = false;
        const key = 'guest:' + entry.providerId + ':' + entry.id;
        const initial: CollectionResourceSnapshot = {
            key, kind: 'static', revision: key, status: 'loading', tracks: [], error: null,
            sync: { status: 'none' }, detail: null, hint: 'urgent', generation: attempt,
        };
        setSnapshot(initial);
        void (async () => {
            try {
                await sourceRegistered(entry.providerId);
                if (cancelled || !isGuest()) return;
                const collection: ProviderCollection = { ...entry, type: 'playlist' };
                const detail = await omni.getCollectionDetail(collection);
                const tracks: SongResult[] = [];
                let offset = 0;
                for (let page = 0; page < 100; page++) {
                    if (cancelled || !isGuest()) return;
                    const result = await omni.getCollectionTracks(collection, { limit: 100, offset });
                    tracks.push(...result.items);
                    if (!result.hasMore) break;
                    if (result.nextOffset <= offset) throw new Error('Invalid pagination');
                    offset = result.nextOffset;
                    if (page === 99) throw new Error('Playlist exceeds limit');
                }
                if (cancelled || !isGuest()) return;
                registerGuestTracks(tracks);
                setSnapshot({ ...initial, status: 'ready', tracks, tracksWhole: true,
                    detail: { ...collection, ...detail, name: config.welcomeText, description: undefined, isOwned: false, isLiked: false, creator: undefined } });
            } catch {
                if (!cancelled) setSnapshot({ ...initial, status: 'error', error: { kind: 'generic', message: '无法加载歌单' } });
            }
        })();
        return () => { cancelled = true; };
    }, [entry, attempt]);

    const readyTracks = snapshot?.status === 'ready' ? snapshot.tracks : null;

    useEffect(() => {
        if (isInteractive && readyTracks?.length) onArrivalShuffle([...readyTracks]);
    }, [isInteractive, onArrivalShuffle, readyTracks]);

    const resource = useMemo<CollectionResource | null>(() => snapshot ? ({
        key: snapshot.key, kind: 'static', getSnapshot: () => snapshot, subscribe: () => noop,
        ensure: noop, reload: () => retry(n => n + 1), resumeSync: noop, canReuse: () => false,
        pause: noop, dispose: noop, removeTracks: async () => {}, removeAt: () => false,
        replaceTrackAt: () => false, replaceAll: async () => false,
    }) : null, [snapshot]);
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
            <div
                data-guest-toolbar=""
                inert={!isInteractive}
                className="relative z-10 flex shrink-0 flex-wrap items-center justify-center gap-2 bg-[var(--bg-color)] px-2 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-[var(--text-primary)] sm:justify-end sm:px-6 [@media(pointer:coarse)]:pr-20"
            >
                {entries.length > 1 && <select aria-label="歌单" value={index} onChange={event => { setSnapshot(null); setIndex(Number(event.target.value)); }}
                    className="min-h-11 max-w-full rounded-full bg-[var(--bg-color)] px-3 py-2">
                    {entries.map((item, i) => <option key={i} value={i}>{item.name}</option>)}
                </select>}
                <button type="button" disabled={!readyTracks?.length} onClick={() => { if (readyTracks?.length) onShuffle([...readyTracks]); }}
                    className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full bg-[var(--text-primary)] px-3 py-2 text-sm text-[var(--bg-color)] disabled:opacity-50">
                    <Shuffle size={16} aria-hidden="true" />
                    {t('playlist.shufflePlay')}
                </button>
                <GuestSubtitleSettings />
                <button type="button" onClick={event => openLoginWindow(null, event.currentTarget)}
                    className="min-h-11 whitespace-nowrap rounded-full border border-current/20 px-3 py-2 text-sm">{t('home.login')}</button>
            </div>
            <div className="relative min-h-0 flex-1 [contain:layout]" data-guest-stage="">
                {collection && <React.Suspense fallback={null}>
                    <LibrarySuiteStageSlot stage={stage} theme={theme} isDaylight={isDaylight}
                        isInteractive={isInteractive} navigation={navigation}
                        onTogglePlayback={onToggle} onEnterPlaybackView={onEnterPlayer} />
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
