import { isGuestAudioQuality, useAudioSettingsStore, type AudioQuality } from '../../stores/useAudioSettingsStore';
import { useOnlineProviderAccountStore } from '../../stores/useOnlineProviderAccountStore';
import { getPlaybackSongKey } from '../../utils/appPlaybackGuards';
import type { SongResult } from '../../types';

// Guest entry and playback share the identity verified during this page session.

type GuestAccounts = Partial<ReturnType<typeof useOnlineProviderAccountStore.getState>['accounts']>;

const providers = [
    'netease', 'qq', 'kugou',
    ...(import.meta.env.VITE_FOLIA_BODIAN_PREVIEW === 'true' ? ['bodian'] : []),
    ...(import.meta.env.VITE_FOLIA_QISHUI_PREVIEW === 'true' ? ['qishui'] : []),
];
export const guestFeatureEnabled = import.meta.env.VITE_FOLIA_GUEST_MODE === 'true'
    && typeof window !== 'undefined' && !(window as Window & { electron?: unknown }).electron;
const allowed = new Set<string>();
const verifiedUsers = new Map<string, string>();

// A background read changes freshness, not the signed-in identity. Forget it only when it leaves or changes.
const rememberVerifiedUsers = ({ accounts }: { accounts: GuestAccounts }) => {
    for (const id of providers) {
        const account = accounts[id];
        if (account?.status !== 'authenticated' || !account.user) {
            verifiedUsers.delete(id);
        } else if (account.freshness === 'fresh') {
            verifiedUsers.set(id, String(account.user.id));
        } else if (verifiedUsers.get(id) !== String(account.user.id)) {
            verifiedUsers.delete(id);
        }
    }
};
if (guestFeatureEnabled) {
    rememberVerifiedUsers(useOnlineProviderAccountStore.getState());
    useOnlineProviderAccountStore.subscribe(rememberVerifiedUsers);
}

export const hasFullAccess = (accounts: GuestAccounts) =>
    !guestFeatureEnabled || providers.some(id => {
        const account = accounts[id];
        return account?.status === 'authenticated' && account.user != null
            && (account.freshness === 'fresh' || verifiedUsers.get(id) === String(account.user.id));
    });
export const useFullAccess = () => useOnlineProviderAccountStore(state => hasFullAccess(state.accounts));
export const useEffectiveAudioQuality = () => {
    const fullAccess = useFullAccess();
    return useAudioSettingsStore(state => fullAccess ? state.audioQuality : state.guestAudioQuality);
};
export const isGuest = () => !hasFullAccess(useOnlineProviderAccountStore.getState().accounts);
export const setEffectiveAudioQuality = (quality: AudioQuality) => {
    const settings = useAudioSettingsStore.getState();
    if (isGuest()) {
        if (isGuestAudioQuality(quality)) settings.setGuestAudioQuality(quality);
    } else {
        settings.setAudioQuality(quality);
    }
};
export const clearGuestTracks = () => allowed.clear();
export const registerGuestTracks = (tracks: SongResult[]) => {
    tracks.forEach(track => allowed.add(getPlaybackSongKey(track)));
};
export const canGuestPlay = (track: SongResult) => !isGuest() || allowed.has(getPlaybackSongKey(track));
