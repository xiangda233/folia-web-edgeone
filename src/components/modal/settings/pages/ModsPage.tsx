import React from 'react';
import { useTranslation } from 'react-i18next';
import { useModMarketStore } from '../../../../mods/market/useModMarketStore';
import { useBrowserMods } from '../../../../mods/web/useBrowserMods';
import { useDesktopSettingsStore } from '../../../../stores/useDesktopSettingsStore';
import { Group, Row, Toggle, option, type SettingsGroupDef, type SettingsOptionDef } from '../kit';
import { useSettingsPage } from './settingsPageContext';

// src/components/modal/settings/pages/ModsPage.tsx
// The desktop 模组 controls: the mod system's master switch, the community mods switch (Folium 2.0, the
// main process's: turning it on asks in a native dialog), and a row that opens the mods window: installed mods
// and the mod market in one, after VS Code's extensions view (src/mods/market/ModsWindow.tsx). The window has
// the room the page does not; the command palette's mods surface shows the same view.

const SYSTEM: SettingsGroupDef = { id: 'modSystem', titleKey: 'options.enableModSystem' };
const MANAGER: SettingsGroupDef = { id: 'modList', titleKey: 'mods.title' };

const O = {
    enabled: option(SYSTEM, 'enableModSystem', 'options.enableModSystem'),
    community: option(SYSTEM, 'enableCommunityMods', 'options.enableCommunityMods'),
    market: option(MANAGER, 'modMarket', 'mods.market'),
};

export const OPTIONS: SettingsOptionDef[] = Object.values(O);

const ModsPage: React.FC = () => {
    const { t } = useTranslation();
    const { isElectron, onOpenModsWindow } = useSettingsPage();
    const enabled = useDesktopSettingsStore(state => state.modSystemEnabled);
    const setEnabled = useDesktopSettingsStore(state => state.handleToggleModSystem);
    const communityEnabled = useDesktopSettingsStore(state => state.modCommunityEnabled);
    const setCommunityEnabled = useDesktopSettingsStore(state => state.handleToggleCommunityMods);
    // From the background update check (mainWindowStart); 0 until it has read the market.
    const updateCount = useModMarketStore(state => state.updateCount);
    const webEnabled = useBrowserMods(state => state.systemEnabled);
    const webCommunity = useBrowserMods(state => state.communityEnabled);
    const webDisabled = useBrowserMods(state => !state.ready || state.busy);
    const webError = useBrowserMods(state => state.error);
    const setWebEnabled = useBrowserMods(state => state.setBrowserModSystemEnabled);
    const setWebCommunity = useBrowserMods(state => state.setBrowserCommunityModsEnabled);

    return (
        <>
            {!isElectron && <p className="mt-5 text-sm text-[color:var(--st-t2)]">{t('mods.web.localOnly')}</p>}
            <Group def={SYSTEM} bare>
                <Row option={O.enabled} hint={t(isElectron ? 'options.enableModSystemDesc' : 'mods.web.systemControl')} note={isElectron ? t('options.enableModSystemDescSub') : undefined}>
                    <Toggle checked={isElectron ? enabled : webEnabled} disabled={!isElectron && webDisabled} onChange={next => {
                        if (isElectron) setEnabled(next);
                        else void setWebEnabled(next);
                    }} />
                </Row>
                <Row option={O.community} hint={t(isElectron ? 'options.enableCommunityModsDesc' : 'mods.web.communityControl')}>
                    <Toggle checked={isElectron ? communityEnabled : webCommunity} disabled={isElectron ? !enabled : webDisabled || !webEnabled} onChange={next => {
                        if (isElectron) void setCommunityEnabled(next);
                        else if (!next || window.confirm(t('mods.web.confirmCommunity'))) void setWebCommunity(next);
                    }} />
                </Row>
            </Group>
            {!isElectron && webError && <p role="alert" className="mt-2 text-xs text-[color:var(--st-warn)]">{t('mods.web.error')}</p>}

            <Group def={MANAGER}>
                <Row
                    option={O.market}
                    hint={t('mods.marketRowDesc')}
                    note={t(isElectron ? 'mods.warning' : 'mods.web.localOnly')}
                    tag={updateCount > 0 ? t('mods.updatesTag', { count: updateCount }) : undefined}
                    disabled={isElectron ? !enabled : !webEnabled}
                    onClick={onOpenModsWindow}
                />
            </Group>
        </>
    );
};

export default ModsPage;
