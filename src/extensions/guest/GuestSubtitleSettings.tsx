import React from 'react';
import { Captions } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSettingsModalStore } from '../../stores/useSettingsModalStore';
import { useFullAccess } from './access';

// Keep subtitle tuning reachable from every guest view through the existing settings window.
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
            className="fixed bottom-6 right-6 z-[80] inline-flex items-center gap-2 rounded-full bg-[var(--bg-color)] px-4 py-2 text-[var(--text-primary)] shadow-lg"
        >
            <Captions size={18} aria-hidden="true" />
            {t('options.previewSubtitleHotspot')}
        </button>
    );
}
