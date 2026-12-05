import { useTranslation } from 'react-i18next';
import { Button } from '@/components/modal/settings/kit';
import { useBrowserMods } from './useBrowserMods';

/** A single audited module to start with. Web installation is local to this browser. */
export const BrowserModCatalog = () => {
    const { t } = useTranslation();
    const { ready, busy, installed, enabled, error, install, toggle, uninstall } = useBrowserMods();
    const disabled = !ready || busy;
    return (
        <section data-web-mod="aurora" className="rounded-lg border border-[var(--st-line)] px-3 py-3">
            <h3 className="text-sm font-semibold text-[color:var(--st-t1)]">{t('mods.web.aurora')}</h3>
            <p className="mt-1 text-xs leading-relaxed text-[color:var(--st-t2)]">
                {t(enabled ? 'mods.web.chooseStyle' : 'mods.web.description')}
            </p>
            <div className="mt-2 flex flex-wrap gap-2" aria-busy={busy}>
                {!installed ? (
                    <Button variant="primary" disabled={disabled} onClick={() => { void install(); }}>{t('mods.view.install')}</Button>
                ) : (
                    <>
                        <Button variant="primary" disabled={disabled} onClick={() => { void toggle(); }}>{t(enabled ? 'mods.view.disable' : 'mods.view.enable')}</Button>
                        <Button disabled={disabled} onClick={() => { void uninstall(); }}>{t('mods.view.uninstall')}</Button>
                    </>
                )}
            </div>
            {error && <p role="alert" className="mt-2 text-xs text-[color:var(--st-warn)]">{t('mods.web.error')}</p>}
        </section>
    );
};
