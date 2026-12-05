// @vitest-environment jsdom
import React, { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OnlineProviderAccountState, useOnlineProviderAccountStore as AccountStore } from '@/stores/useOnlineProviderAccountStore';
import type { SongResult } from '@/types';
import type { ProviderAccountSnapshot } from '@/services/onlineMusic/providerAccountCache';
import type * as GuestAccess from '@/extensions/guest/access';

// Keeps a verified visitor session standing while its home playlists refresh.

vi.mock('@/services/onlineMusic/providerRegistry', () => ({ getOnlineMusicProvider: vi.fn() }));
vi.mock('@/services/onlineMusic/providerAccountCache', () => ({
    saveProviderAccountSnapshot: vi.fn(async (_id: string, snapshot: Omit<ProviderAccountSnapshot, 'version' | 'savedAt'>) => ({ ...snapshot, version: 1, savedAt: 10_000 })),
}));

let access: typeof GuestAccess;
let accountStore: typeof AccountStore;
let root: Root | null = null;

const signedIn = (freshness: OnlineProviderAccountState['freshness'] = 'fresh', userId = 'listener'): Partial<OnlineProviderAccountState> => ({
    status: 'authenticated', user: { id: userId, nickname: 'Listener' }, hydration: 'ready', freshness,
});

beforeEach(async () => {
    vi.resetModules();
    vi.stubEnv('VITE_FOLIA_GUEST_MODE', 'true');
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    accountStore = (await import('@/stores/useOnlineProviderAccountStore')).useOnlineProviderAccountStore;
    accountStore.setState({ accounts: {} });
    access = await import('@/extensions/guest/access');
});

afterEach(() => {
    act(() => root?.unmount());
    root = null;
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
});

describe('guest access during account refresh', () => {
    it('routes the existing panel setting to the guest or signed-in preference', async () => {
        const { useAudioSettingsStore } = await import('@/stores/useAudioSettingsStore');
        const read = useAudioSettingsStore.getState;
        localStorage.removeItem('folia_guest_audio_quality');
        localStorage.removeItem('default_audio_quality');
        expect(read().guestAudioQuality).toBe('hires');
        access.setEffectiveAudioQuality('standard');
        expect(read().guestAudioQuality).toBe('standard');
        expect(localStorage.getItem('folia_guest_audio_quality')).toBe('standard');
        expect(localStorage.getItem('default_audio_quality')).toBeNull();
        accountStore.getState().updateAccount('netease', signedIn());
        access.setEffectiveAudioQuality('lossless');
        expect(read().audioQuality).toBe('lossless');
        expect(read().guestAudioQuality).toBe('standard');
        localStorage.removeItem('folia_guest_audio_quality');
        localStorage.removeItem('default_audio_quality');
    });

    it.each(['stale', 'refreshing', 'error'] as const)('waits for initial verification when a kept account is %s', freshness => {
        accountStore.getState().updateAccount('netease', signedIn(freshness));
        expect(access.isGuest()).toBe(true);
        accountStore.getState().updateAccount('netease', { freshness: 'fresh' });
        expect(access.isGuest()).toBe(false);
    });

    it('retains a verified account through refresh, failure and retry', () => {
        accountStore.getState().updateAccount('netease', signedIn());
        for (const freshness of ['refreshing', 'error', 'refreshing', 'fresh'] as const) {
            accountStore.getState().updateAccount('netease', { freshness });
            expect(access.isGuest()).toBe(false);
        }
    });

    it('requires verification again after sign-out, including for the same user', () => {
        accountStore.getState().updateAccount('netease', signedIn());
        accountStore.getState().clearAccount('netease');
        expect(access.isGuest()).toBe(true);
        accountStore.getState().updateAccount('netease', signedIn('refreshing'));
        expect(access.isGuest()).toBe(true);
    });

    it('requires verification for a different user', () => {
        accountStore.getState().updateAccount('netease', signedIn());
        accountStore.getState().updateAccount('netease', signedIn('refreshing', 'other-listener'));
        expect(access.isGuest()).toBe(true);
        accountStore.getState().updateAccount('netease', { freshness: 'fresh' });
        expect(access.isGuest()).toBe(false);
    });

    it('keeps platforms independent and retains access through another verified platform', () => {
        accountStore.getState().updateAccount('netease', signedIn());
        accountStore.getState().updateAccount('qq', signedIn('refreshing'));
        accountStore.getState().clearAccount('netease');
        expect(access.isGuest()).toBe(true);
        accountStore.getState().updateAccount('qq', { freshness: 'fresh' });
        accountStore.getState().updateAccount('qq', { freshness: 'refreshing' });
        expect(access.isGuest()).toBe(false);
        accountStore.getState().clearAccount('qq');
        expect(access.isGuest()).toBe(true);
    });

    it('forgets verification if the account disappears', () => {
        accountStore.getState().updateAccount('netease', signedIn());
        accountStore.setState({ accounts: {} });
        accountStore.getState().updateAccount('netease', signedIn('refreshing'));
        expect(access.isGuest()).toBe(true);
    });

    it('keeps the mounted home and playback entry available during a delayed home playlist read', async () => {
        const { createAccountReads } = await import('@/services/onlineMusic/account/accountRead');
        const registry = await import('@/services/onlineMusic/providerRegistry');
        let finish!: (page: { items: []; hasMore: false; nextOffset: number }) => void;
        const page = new Promise<{ items: []; hasMore: false; nextOffset: number }>(resolve => { finish = resolve; });
        vi.mocked(registry.getOnlineMusicProvider).mockReturnValue({
            id: 'netease', displayName: 'Fixture',
            capabilities: {
                search: false, playback: false, lyrics: false, auth: true, userLibrary: true,
                playlists: true, albums: false, artists: false, recommendations: false,
                mutations: false, wordByWordLyrics: false,
            },
            normalizeSong: () => { throw new Error('No song normalization in this fixture'); },
            auth: { getLoginStatus: async () => ({ id: 'listener', nickname: 'Listener' }), logout: async () => {} },
            library: { getUserPlaylists: () => page },
        });
        accountStore.getState().updateAccount('netease', signedIn());
        const observed: boolean[] = [];
        const Probe = () => {
            const full = access.useFullAccess();
            useEffect(() => { observed.push(full); }, [full]);
            return React.createElement('span', null, full ? 'home' : 'guest');
        };
        const container = document.createElement('div');
        root = createRoot(container);
        await act(async () => { root!.render(React.createElement(Probe)); });
        const reads = createAccountReads({
            beginLikedRead: () => undefined,
            applyLikedRead: () => ({ changed: false, alike: true }),
            forgetLikePresses: () => {},
            now: () => 10_000,
        });
        let pending!: ReturnType<typeof reads.readAtHome>;
        await act(async () => { pending = reads.readAtHome('netease'); });
        expect(accountStore.getState().accounts.netease.freshness).toBe('refreshing');
        expect(container.textContent).toBe('home');
        const song: SongResult = {
            id: 'outside-guest-playlist', name: 'Track', artists: [], album: { id: '', name: '' }, durationMs: 1,
            sourceRef: { kind: 'online', providerId: 'netease', mediaId: 'outside-guest-playlist' },
        };
        expect(access.canGuestPlay(song)).toBe(true);
        await act(async () => { finish({ items: [], hasMore: false, nextOffset: 0 }); await pending; });
        expect(container.textContent).toBe('home');
        expect(observed).toEqual([true]);
        act(() => { accountStore.getState().clearAccount('netease'); });
        expect(container.textContent).toBe('guest');
        expect(observed).toEqual([true, false]);
        expect(access.canGuestPlay(song)).toBe(false);
    });
});
