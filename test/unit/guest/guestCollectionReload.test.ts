// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import GuestCollection from '@/extensions/guest/GuestCollection';
import { loadGuestCollection } from '@/extensions/guest/loadGuestCollection';
import { registerGuestTracks } from '@/extensions/guest/access';
import { resolveReloadCapability } from '@/library/core/collection/collectionCapabilities';
import type { LibraryCollectionSurfaceProps } from '@/library/core/suite/suite.contract';
import type { CollectionResource } from '@/library/core/shared/resource.contract';
import type { SongResult, Theme } from '@/types';

// Tests the original reload capability, retained tracks and stale-result protection at the guest host.

const observed = vi.hoisted(() => ({ resource: null as CollectionResource | null, actions: [] as readonly string[] }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@/library/suites/bravais/BravaisCollection', () => ({
    default: ({ resource, declaredActions }: LibraryCollectionSurfaceProps) => {
        observed.resource = resource;
        observed.actions = declaredActions.actions;
        return null;
    },
}));
vi.mock('@/library/app/LibrarySuiteStageSlot', () => ({ default: () => null }));
vi.mock('@/library/registry', () => ({ resolveLibraryStage: () => null }));
vi.mock('@/extensions/guest/loadGuestCollection', () => ({ loadGuestCollection: vi.fn() }));
vi.mock('@/extensions/guest/access', () => ({ registerGuestTracks: vi.fn(), isGuest: () => true }));

let root: Root | null;
const song: SongResult = {
    id: 'one', name: 'Track', artists: [], album: { id: '', name: '' }, durationMs: 1,
    sourceRef: { kind: 'online', providerId: 'fixture', mediaId: 'one' },
};
const theme: Theme = {
    name: 'Fixture', backgroundColor: '#000', primaryColor: '#fff', accentColor: '#fff', secondaryColor: '#aaa',
    fontStyle: 'sans', animationIntensity: 'calm',
};
const props = {
    theme, isDaylight: false, isInteractive: true,
    onPlay: vi.fn(), onPlayAll: vi.fn(), onShuffle: vi.fn(), onToggle: vi.fn(), onEnterPlayer: vi.fn(), onOpenLattice: vi.fn(),
};
const mount = async () => {
    root = createRoot(document.createElement('div'));
    await act(async () => { root!.render(React.createElement(GuestCollection, props)); });
};

beforeEach(() => {
    vi.resetAllMocks();
    observed.resource = null;
    observed.actions = [];
    root = null;
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
    act(() => root?.unmount());
    vi.restoreAllMocks();
});

describe('guest collection reload', () => {
    it('offers the native reload control after a failure and recovers on click', async () => {
        vi.mocked(loadGuestCollection).mockRejectedValueOnce(new Error('Offline')).mockResolvedValue({ detail: null, tracks: [song] });
        await mount();
        const resource = observed.resource!;
        expect(observed.actions).toContain('reload');
        expect(resource.getSnapshot().status).toBe('error');
        expect(resolveReloadCapability({ kind: resource.kind, status: resource.getSnapshot().status, collectionType: 'playlist' }).enabled).toBe(true);
        await act(async () => { resource.reload(); });
        expect(observed.resource!.getSnapshot()).toMatchObject({ status: 'ready', tracks: [song] });
        expect(registerGuestTracks).toHaveBeenCalledExactlyOnceWith([song]);
    });

    it('retains the loaded list on reload and ignores repeated reload requests while pending', async () => {
        vi.mocked(loadGuestCollection).mockResolvedValueOnce({ detail: null, tracks: [song] });
        await mount();
        let finish!: () => void;
        vi.mocked(loadGuestCollection).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ detail: null, tracks: [song] }); }));
        const resource = observed.resource!;
        await act(async () => { resource.reload(); resource.reload(); });
        expect(observed.resource!.getSnapshot()).toMatchObject({ status: 'loading', tracks: [song] });
        expect(loadGuestCollection).toHaveBeenCalledTimes(2);
        expect(resolveReloadCapability({ kind: 'online', status: 'loading', collectionType: 'playlist' }).enabled).toBe(false);
        await act(async () => { finish(); });
        expect(observed.resource!.getSnapshot().status).toBe('ready');
        expect(props.onPlay).not.toHaveBeenCalled();
        expect(props.onToggle).not.toHaveBeenCalled();
    });

    it('retains a previously loaded list if a later reload fails', async () => {
        vi.mocked(loadGuestCollection).mockResolvedValueOnce({ detail: null, tracks: [song] }).mockRejectedValueOnce(new Error('Offline'));
        await mount();
        await act(async () => { observed.resource!.reload(); });
        expect(observed.resource!.getSnapshot()).toMatchObject({ status: 'error', tracks: [song], tracksWhole: true });
    });

    it('aborts on unmount and never registers a late playlist result', async () => {
        let finish!: () => void;
        vi.mocked(loadGuestCollection).mockImplementationOnce(() => new Promise(resolve => { finish = () => resolve({ detail: null, tracks: [song] }); }));
        await mount();
        const signal = vi.mocked(loadGuestCollection).mock.calls[0][1];
        act(() => root!.unmount());
        root = null;
        expect(signal.aborted).toBe(true);
        await act(async () => { finish(); });
        expect(registerGuestTracks).not.toHaveBeenCalled();
    });
});
