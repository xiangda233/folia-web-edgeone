import React from 'react';
import { Captions } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSettingsModalStore } from '../../stores/useSettingsModalStore';
import { useFullAccess } from './access';

// Reuse the saved subtitle options from the guest toolbar.
export default function GuestSubtitleSettings() {
    const { t } = useTranslation();
    const fullAccess = useFullAccess();
    const isSettingsOpen = useSettingsModalStore(state => state.settingsModalState.isOpen);
    const openSettings = useSettingsModalStore(state => state.openSettings);

    if (fullAccess || isSettingsOpen) return null;

    return (
        <button
            type="button"
            onClick={() => openSettings('options', 'visualizer', 'subtitle')}
            className="inline-flex min-h-11 items-center gap-1.5 whitespace-nowrap rounded-full border border-current/20 px-3 py-2 text-sm"
        >
            <Captions size={18} aria-hidden="true" />
            {t('options.previewSubtitleHotspot')}
        </button>
    );
}
