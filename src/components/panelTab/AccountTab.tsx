import React from 'react';
import { LogOut, RefreshCw, Crown, User as UserIcon, Download, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useFullAccess } from '../../extensions/guest/access';
import { GUEST_AUDIO_QUALITIES } from '../../stores/useAudioSettingsStore';
import type { AudioQualityPreference } from '../../types/onlineMusic';
import type { LibraryAccountController, LibraryAccountSnapshot } from '../../library/core/account/account.contract';
import { useLibraryAccountProviders, useLibraryAccountSelector } from '../../library/core/account/useLibraryAccount';
import { canLogoutProvider } from '../../library/core/account/accountRules';
import { omni } from '../../services/onlineMusic/omni';
import { providerDisplayName } from '../../i18n/providerName';
import { openLoginWindow } from '../login/loginWindowStore';
import { PlatformMark } from '../login/PlatformMark';
import { Select } from '../modal/settings/kit';
import { useKitReducedMotion } from '../modal/settings/kit/motion';
import { GroupLine } from './shell/GroupLine';
import { PanelButton } from './shell/PanelButton';
import { PanelIconButton } from './shell/PanelIconButton';
import { PanelRow } from './shell/PanelRow';
import { shortAccountId } from '../../utils/accountIdDisplay';
import type { SongResult } from '../../types';
import { getPlaybackSourceRef } from '../../utils/appPlaybackGuards';
import { AudioDownloadMetadataError, downloadOnlineSongAudio } from '../../services/onlineMusic/downloadAudio';
import { beginStatusLoading, cancelStatusLoading, completeStatusLoading, failStatusLoading, setStatusMessage } from '../../stores/useStatusMessageStore';
import { PlaybackSignalPathButton } from '../hifi/PlaybackSignalPathButton';

// src/components/panelTab/AccountTab.tsx
// The panel's account tab: who is signed in on the active platform (or that nobody is, or that the
// sign-in ran out, with the way to the home page and its sign-in window), the default audio quality as one row with a pick list, and the
// button that syncs the account's data. The platform, its account and the sign-out come from the
// account controller (library/core/account/providerAccountController.service.ts), which asks first.

interface AccountTabProps {
    /** 在线账户 controller：当前平台、它的账号与登出都经它（与登录窗口同一条路）。 */
    accountController: LibraryAccountController;
    currentSong?: SongResult | null;
    audioQuality: AudioQualityPreference;
    onAudioQualityChange: (quality: AudioQualityPreference) => void;
    onSyncData: () => void;
    isSyncing: boolean;
    onNavigateHome: () => void;
}

const AUDIO_QUALITY_OPTIONS: Array<{
    value: AudioQualityPreference;
    labelKey: string;
}> = [
    { value: 'standard', labelKey: 'account.qualityStandard' },
    { value: 'high', labelKey: 'account.qualityExhigh' },
    { value: 'ultra', labelKey: 'account.qualityUltra' },
    { value: 'lossless', labelKey: 'account.qualityLossless' },
    { value: 'hires', labelKey: 'account.qualityHires' },
    { value: 'jymaster', labelKey: 'account.qualityJymaster' },
];

const selectLogoutPending = (snapshot: LibraryAccountSnapshot) => snapshot.logout.status === 'pending';

const AccountTab: React.FC<AccountTabProps> = ({
    accountController,
    currentSong,
    audioQuality,
    onAudioQualityChange,
    onSyncData,
    isSyncing,
    onNavigateHome,
}) => {
    const { t } = useTranslation();
    const reduced = useKitReducedMotion();
    const [isDownloading, setIsDownloading] = React.useState(false);
    // 当前平台取 controller 快照里回落过的那个，账号是它自己的（不拿别的平台的账号顶上）。
    const { providers, activeProviderId } = useLibraryAccountProviders(accountController);
    const activeSummary = providers.find(provider => provider.providerId === activeProviderId);
    const activeUser = activeSummary?.user || null;
    // 登出按钮只在 controller 会接受时可用（账号已经显示、平台却还没确认登录着的那一会儿不可用），登出进行中同样不可用。
    const logoutPending = useLibraryAccountSelector(accountController, selectLogoutPending);
    const canLogout = !logoutPending && canLogoutProvider(activeSummary);
    // Only the levels the active provider tells apart are offered. The stored preference is one
    // value for every provider: where this one does not list it, the level it stands for here is lit.
    const fullAccess = useFullAccess();
    const playingSource = currentSong ? getPlaybackSourceRef(currentSong) : null;
    const qualityProviderId = playingSource?.kind === 'online' ? playingSource.providerId : activeProviderId;
    const qualityLevels: readonly AudioQualityPreference[] = fullAccess
        ? omni.getAudioQualityLevels(qualityProviderId)
        : GUEST_AUDIO_QUALITIES.filter(level => level !== 'jymaster' || qualityProviderId === 'netease');
    const qualityOptions = AUDIO_QUALITY_OPTIONS.filter(option => qualityLevels.includes(option.value));
    const litQuality = fullAccess ? omni.resolveAudioQuality(qualityProviderId, audioQuality)
        : audioQuality === 'jymaster' && qualityProviderId !== 'netease' ? 'hires' : audioQuality;
    // A provider whose sound the preference does not choose now (its own player has its own setting) says where it is set.
    const qualityNoticeKey = fullAccess ? omni.audioQualityNoticeKey(qualityProviderId) : undefined;
    const canDownloadCurrentSong = (() => {
        if (!currentSong) return false;
        const sourceRef = getPlaybackSourceRef(currentSong);
        if (sourceRef.kind !== 'online') return false;
        try {
            const capabilities = omni.getProviderCapabilities(sourceRef.providerId);
            return capabilities.playback
                && omni.isSourceSwitchedOn(sourceRef.providerId)
                && !omni.audioQualityNoticeKey(sourceRef.providerId);
        } catch {
            return false;
        }
    })();

    const handleLogout = () => accountController.logout(activeProviderId);
    // The sign-in of the platform in use ran out: the account has left, and the row says so.
    const ranOut = !activeUser && activeSummary?.error === 'auth-required';
    // To the home page, with the sign-in window open there: on that platform when its sign-in ran out.
    const signInOnHome = () => {
        openLoginWindow(ranOut ? activeProviderId : null);
        onNavigateHome();
    };

    const handleDownloadCurrentSong = async () => {
        if (!currentSong || !canDownloadCurrentSong || isDownloading) return;
        setIsDownloading(true);
        const loading = beginStatusLoading(t('account.downloadingSong'), { channel: 'audio-download' });
        try {
            const result = await downloadOnlineSongAudio(currentSong, audioQuality);
            if (result.kind === 'downloaded') {
                completeStatusLoading(loading, t('account.downloadSuccess'));
            } else {
                cancelStatusLoading(loading);
                setStatusMessage({
                    type: 'info',
                    text: t(result.kind === 'preview' ? 'account.downloadPreviewUnavailable'
                        : result.kind === 'master-unavailable' ? 'account.downloadMasterUnavailable' : 'account.downloadUnavailable'),
                });
            }
        } catch (error) {
            console.warn('[AccountTab] Current-song download failed', error);
            const failureKey = error instanceof AudioDownloadMetadataError
                ? { lyrics: 'account.downloadLyricsFailed', cover: 'account.downloadCoverFailed', embedding: 'account.downloadEmbeddingFailed' }[error.reason]
                : 'account.downloadFailed';
            failStatusLoading(loading, t(failureKey));
        } finally {
            setIsDownloading(false);
        }
    };

    return (
        <div>
            {activeUser ? (
                <div className="flex min-h-14 items-center gap-3 py-1 pl-1">
                    <span className="relative shrink-0">
                        {activeUser.avatarUrl ? (
                            <img
                                src={activeUser.avatarUrl.replace('http:', 'https:')}
                                className="h-10 w-10 rounded-full bg-[var(--st-fill)] object-cover"
                                alt={activeUser.nickname}
                            />
                        ) : (
                            <span className="grid h-10 w-10 place-items-center rounded-full bg-[var(--st-fill)] text-[color:var(--st-t3)]">
                                <UserIcon size={18} />
                            </span>
                        )}
                        {/* The platform's mark, on the corner of the picture. */}
                        <span className="absolute -bottom-[3px] -right-[3px] inline-flex rounded-full shadow-[0_0_0_2px_var(--st-win)]">
                            <PlatformMark providerId={activeProviderId} size={16} />
                        </span>
                    </span>
                    <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5 text-sm font-semibold leading-5">
                            <span className="truncate">{activeUser.nickname}</span>
                            {Boolean(activeUser.vipType && activeUser.vipType !== 0) && (
                                <Crown size={14} className="shrink-0 text-[color:var(--st-warn)]" />
                            )}
                        </div>
                        <div className="truncate text-xs leading-[18px] text-[color:var(--st-t2)]">
                            {activeSummary ? providerDisplayName(t, activeSummary, activeProviderId) : activeProviderId} · ID: {shortAccountId(String(activeUser.id))}
                        </div>
                    </div>
                    <PanelIconButton label={t('account.logout')} disabled={!canLogout} onClick={() => void handleLogout()}>
                        <LogOut size={17} />
                    </PanelIconButton>
                </div>
            ) : (
                <PanelRow label={ranOut ? t('status.loginExpired') : t('account.guestMode')}>
                    <PanelButton onClick={signInOnHome}>{t('account.loginOnHome')}</PanelButton>
                </PanelRow>
            )}

            <GroupLine />

            {/* Provider-independent audio quality preference; each online provider maps these semantic presets. */}
            <PanelRow label={t('account.audioQuality')}>
                {qualityNoticeKey ? (
                    <span className="text-right text-xs leading-[18px] text-[color:var(--st-t2)]">{t(qualityNoticeKey)}</span>
                ) : (
                    <Select
                        name={t('account.audioQuality')}
                        // The panel sits at the bottom of the window: a list that opens down covers the tab row.
                        preferAbove
                        value={litQuality}
                        options={qualityOptions.map(option => ({ value: option.value, label: t(option.labelKey) }))}
                        // (The lit level is where the stored preference already stands on this provider: choosing it
                        // changes nothing here, and must not lower what is stored for the other providers.)
                        onChange={(quality) => { if (quality !== litQuality) onAudioQualityChange(quality); }}
                    />
                )}
                {canDownloadCurrentSong && (
                    <PanelButton disabled={isDownloading} onClick={() => void handleDownloadCurrentSong()}>
                        {isDownloading ? (
                            <><Loader2 size={14} className="animate-spin" />{t('account.downloadingSong')}</>
                        ) : (
                            <><Download size={14} />{t('account.downloadSong')}</>
                        )}
                    </PanelButton>
                )}
            </PanelRow>

            <PlaybackSignalPathButton />

            {activeUser && (
                <div className="flex px-1 py-2">
                    <PanelButton grow disabled={isSyncing} onClick={onSyncData}>
                        <RefreshCw size={14} className={isSyncing && !reduced ? 'animate-spin' : undefined} />
                        {isSyncing ? t('account.syncing') : t('account.syncData')}
                    </PanelButton>
                </div>
            )}
        </div>
    );
};

export default AccountTab;
