import { useOnlineProviderAccountStore } from '../../stores/useOnlineProviderAccountStore';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import type { SongResult } from '../../types';

const providers = ['netease', 'qq', 'kugou'];
export const guestFeatureEnabled = import.meta.env.VITE_FOLIA_GUEST_MODE === 'true'
    && typeof window !== 'undefined' && !(window as Window & { electron?: unknown }).electron;
const allowed = new Set<string>();
export const hasFullAccess = (accounts: ReturnType<typeof useOnlineProviderAccountStore.getState>['accounts']) =>
    !guestFeatureEnabled || providers.some(id => {
        const account = accounts[id];
        return account?.status === 'authenticated' && account.user != null
            && account.freshness === 'fresh';
    });
export const useFullAccess = () => useOnlineProviderAccountStore(state => hasFullAccess(state.accounts));
export const isGuest = () => !hasFullAccess(useOnlineProviderAccountStore.getState().accounts);
export const clearGuestTracks = () => allowed.clear();
export const registerGuestTracks = (tracks: SongResult[]) => {
    tracks.forEach(track => allowed.add(getPlaybackSongKey(track)));
};
export const canGuestPlay = (track: SongResult) => !isGuest() || allowed.has(getPlaybackSongKey(track));
