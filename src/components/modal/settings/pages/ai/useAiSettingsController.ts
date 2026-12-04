import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { openAIEndpointOf } from '../../../../../utils/openAIEndpoint';
import { useSettingsPage } from '../settingsPageContext';
import { isValidBrowserAiSettings, resolveAiProviderPreset, type AiSettings } from '../../../../../services/aiText';
import { clearWebAiKey, defaultAiSettings, readWebAiDocument, saveWebAiSettings, useWebAiSettingsStore, webAiKeyOf, WEB_AI_STORAGE_KEY } from '../../../../../stores/useWebAiSettingsStore';

// One controller contract for the official JSX. Desktop delegates to the existing settings model;
// web owns form drafts only and delegates persistence/credentials to its isolated browser store.
const withoutKeys = (settings: AiSettings): AiSettings => ({ ...settings, GEMINI_API_KEY: '', OPENAI_API_KEY: '' });

const useWebAiController = () => {
    const { t } = useTranslation();
    const revision = useWebAiSettingsStore(state => state.revision);
    const document = readWebAiDocument();
    const [settings, setSettings] = useState(() => withoutKeys(document.profiles[document.active]?.settings ?? defaultAiSettings(document.active)));
    const [drafts, setDrafts] = useState<Partial<Record<string, AiSettings>>>({});
    const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved'>('idle');
    const [error, setError] = useState<string | null>(null);
    const id = resolveAiProviderPreset(settings).id;
    const saved = document.profiles[id];
    useEffect(() => {
        const refresh = (event: StorageEvent) => {
            if (event.key === WEB_AI_STORAGE_KEY || event.key === null) useWebAiSettingsStore.getState().refresh();
        };
        window.addEventListener('storage', refresh);
        return () => window.removeEventListener('storage', refresh);
    }, []);

    const patch = (next: Partial<AiSettings>) => {
        setSaveStatus('idle');
        setError(null);
        const nextId = next.AI_PROVIDER_PRESET;
        if (nextId && nextId !== id) {
            setDrafts(previous => ({ ...previous, [id]: settings }));
            const profile = document.profiles[nextId];
            setSettings(drafts[nextId] ?? (profile ? withoutKeys(profile.settings) : { ...defaultAiSettings(nextId), ...next }));
        } else setSettings(previous => ({ ...previous, ...next }));
    };

    const save = () => {
        try {
            const keyName = settings.AI_PROVIDER === 'gemini' ? 'GEMINI_API_KEY' : 'OPENAI_API_KEY';
            const bound = settings.AI_PROVIDER === 'gemini' || saved?.keyOrigin === openAIEndpointOf(settings.OPENAI_API_URL);
            const next = { ...settings, [keyName]: settings[keyName].trim() || (bound && saved ? webAiKeyOf(saved.settings) : '') };
            if (!isValidBrowserAiSettings(next)) return;
            saveWebAiSettings(next);
            setSettings(withoutKeys(next));
            setDrafts(previous => ({ ...previous, [id]: withoutKeys(next) }));
            setSaveStatus('saved');
            setError(null);
        } catch {
            setError(t('options.webAiStorageError'));
            setSaveStatus('idle');
        }
    };

    const clear = () => {
        try {
            clearWebAiKey(id);
            setSettings(withoutKeys(settings));
            setDrafts(previous => ({ ...previous, [id]: withoutKeys(settings) }));
            setSaveStatus('idle');
            setError(null);
        } catch { setError(t('options.webAiStorageError')); }
    };

    return {
        settings, setAi: patch, save, saveStatus, clear, error,
        savedKeys: { GEMINI_API_KEY: Boolean(saved?.settings.GEMINI_API_KEY), OPENAI_API_KEY: Boolean(saved?.settings.OPENAI_API_KEY) },
        savedEndpoint: saved?.keyOrigin ?? null,
        // A saved/cleared key invalidates connection tests and fetched models even when its status stays true.
        revision,
    };
};

export const useAiSettingsController = () => {
    const context = useSettingsPage();
    const web = useWebAiController();
    if (!context.isElectron) return { ...web, isElectron: false };
    const desktop = context.viewProps.desktop.model;
    return {
        isElectron: true, settings: desktop.electronSettings,
        setAi: (patch: Partial<AiSettings>) => desktop.setElectronSettings(previous => ({ ...previous, ...patch })),
        save: desktop.onSaveElectronSettings, saveStatus: desktop.electronSaveStatus,
        clear: desktop.onClearAiApiKey, savedKeys: desktop.savedAiApiKeys,
        savedEndpoint: desktop.savedOpenAIKeyEndpoint, error: null, revision: 0,
    };
};
