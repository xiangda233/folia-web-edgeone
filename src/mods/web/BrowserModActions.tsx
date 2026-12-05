import { useTranslation } from 'react-i18next';
import { Button } from '@/components/modal/settings/kit';
import type { ModViewItem } from '../market/marketModel';
import { browserCompatibility } from './browserCompatibility';
import { useBrowserMods } from './useBrowserMods';

// Uses the same install/enable/update lifecycle in list rows and the selected official-market detail.
export const BrowserModActions = ({ item, compact = false }: { item: ModViewItem; compact?: boolean }) => {
    const { t } = useTranslation();
    const { busy, ready, error, lastError, install, toggle, uninstall, systemEnabled, communityEnabled } = useBrowserMods();
    const entry = item.market;
    const installed = item.installed;
    const compatibility = entry ? browserCompatibility(entry) : 'compatible';
    const disabled = busy || !ready;
    const marketBlocked = !systemEnabled || !communityEnabled;
    const policyHint = !systemEnabled ? 'mods.web.systemControl' : !communityEnabled ? 'mods.web.communityControl' : null;
    const controls = !installed && compatibility !== 'compatible' ? (
        <Button disabled onClick={() => {}}>{t(`mods.web.${compatibility === 'desktop' ? 'desktopRequired' : 'versionRequired'}`)}</Button>
    ) : (
        <>
            {entry && (!installed || item.hasUpdate) && compatibility === 'compatible' ? (
                <Button variant="primary" disabled={disabled || marketBlocked} onClick={() => { void install(item.id, entry); }}>
                    {t(installed ? 'mods.view.updateTo' : 'mods.view.install', { version: entry.version })}
                </Button>
            ) : null}
            {installed ? <Button variant={installed.enabled ? undefined : 'primary'} disabled={disabled || marketBlocked} onClick={() => { void toggle(item.id, !installed.enabled); }}>
                {t(installed.enabled ? 'mods.view.disable' : 'mods.view.enable')}
            </Button> : null}
            {installed && !compact ? <Button disabled={disabled} onClick={() => { void uninstall(item.id); }}>{t('mods.view.uninstall')}</Button> : null}
        </>
    );
    if (compact) return <div className="flex flex-wrap gap-1">{controls}</div>;
    return (
        <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">{controls}</div>
            <p className="text-xs leading-relaxed text-[color:var(--st-t2)]">{t(policyHint ?? (compatibility === 'compatible' ? 'mods.web.installHint' : 'mods.web.compatibilityHint'))}</p>
            {error ? <p role="alert" className="text-xs text-[color:var(--st-warn)]">{t(lastError === 'web-mod-stale' ? 'mods.web.changedInAnotherTab' : lastError === 'web-mod-worker' ? 'mods.web.workerRequired' : 'mods.web.error')}</p> : null}
        </div>
    );
};
