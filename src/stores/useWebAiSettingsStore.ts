import { create } from 'zustand';
import { AI_PROVIDER_PRESETS, resolveAiProviderPreset } from '../../shared/ai/providerRegistry.mjs';
import { readStoredString, removeStoredKey, setStoredString } from './storagePrimitives';
import { openAIEndpointOf } from '../utils/openAIEndpoint';
import type { AiSettings, SavedAiProfile, WebAiDocument } from '../services/ai/aiSettings';

// Credentials stay out of appearance export/sync. The shared AI service and official settings UI
// both use this store, so the credential state lives outside the component directory.
export const WEB_AI_STORAGE_KEY = 'folia_web_ai_v1';
export const LEGACY_DEEPSEEK_STORAGE_KEY = 'folia_web_deepseek_ai_v1';

export const defaultAiSettings = (id = 'deepseek'): AiSettings => {
    const preset = AI_PROVIDER_PRESETS.find(value => value.id === id) ?? AI_PROVIDER_PRESETS[0];
    return {
        AI_PROVIDER: preset.protocol === 'gemini' ? 'gemini' : 'openai', AI_PROVIDER_PRESET: preset.id,
        GEMINI_API_KEY: '', GEMINI_API_MODEL: preset.protocol === 'gemini' ? preset.recommendedModel ?? '' : '',
        OPENAI_API_KEY: '', OPENAI_API_URL: preset.baseUrl,
        OPENAI_API_MODEL: preset.recommendedModel ?? '', OPENAI_API_TEMPERATURE: '0.7',
        OPENAI_API_STREAM: false, USE_SYSTEM_PROXY_FOR_AI: false,
    };
};

const emptyDocument = (): WebAiDocument => ({ version: 1, active: 'deepseek', profiles: {} });

/** Read only registered fields; never merge arbitrary persisted objects into the form. */
const parseProfile = (id: string, raw: unknown): SavedAiProfile | null => {
    if (!raw || typeof raw !== 'object') return null;
    const profile = raw as Partial<SavedAiProfile>;
    if (!profile.settings || typeof profile.settings !== 'object') return null;
    const settings = defaultAiSettings(id);
    const source = profile.settings as unknown as Record<string, unknown>;
    for (const key of Object.keys(settings) as (keyof AiSettings)[]) {
        if (typeof settings[key] === 'string' && typeof source[key] === 'string') {
            Object.assign(settings, { [key]: source[key] });
        }
    }
    settings.AI_PROVIDER_PRESET = id;
    settings.AI_PROVIDER = id === 'gemini' ? 'gemini' : 'openai';
    settings.OPENAI_API_STREAM = source.OPENAI_API_STREAM === true;
    settings.USE_SYSTEM_PROXY_FOR_AI = false;
    return { settings, keyOrigin: typeof profile.keyOrigin === 'string' ? profile.keyOrigin : null };
};

export const readWebAiDocument = (): WebAiDocument => {
    try {
        const raw = readStoredString(WEB_AI_STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw) as Partial<WebAiDocument>;
            if (parsed.version !== 1) return emptyDocument();
            const document = emptyDocument();
            for (const preset of AI_PROVIDER_PRESETS) {
                const profile = parseProfile(preset.id, parsed.profiles?.[preset.id]);
                if (profile) document.profiles[preset.id] = profile;
            }
            if (typeof parsed.active === 'string' && AI_PROVIDER_PRESETS.some(value => value.id === parsed.active)) document.active = parsed.active;
            return document;
        }
        const legacy = readStoredString(LEGACY_DEEPSEEK_STORAGE_KEY);
        if (legacy) {
            const old = JSON.parse(legacy) as { apiKey?: unknown; apiUrl?: unknown; model?: unknown };
            if (typeof old.apiKey === 'string' && old.apiKey.trim()) {
                const settings = defaultAiSettings();
                settings.OPENAI_API_KEY = old.apiKey.trim();
                if (typeof old.apiUrl === 'string') settings.OPENAI_API_URL = old.apiUrl;
                if (typeof old.model === 'string') settings.OPENAI_API_MODEL = old.model;
                const preset = resolveAiProviderPreset(settings);
                settings.AI_PROVIDER_PRESET = preset.id;
                return { version: 1, active: preset.id, profiles: { [preset.id]: { settings, keyOrigin: openAIEndpointOf(settings.OPENAI_API_URL) } } };
            }
        }
    } catch {
        // A damaged credential document behaves like an empty form; the original is kept on disk.
    }
    return emptyDocument();
};

export const readWebAiSettings = (): AiSettings => {
    const document = readWebAiDocument();
    return document.profiles[document.active]?.settings ?? defaultAiSettings(document.active);
};

export const webAiKeyOf = (settings: AiSettings): string => settings.AI_PROVIDER === 'gemini' ? settings.GEMINI_API_KEY : settings.OPENAI_API_KEY;

export const hasWebAiKey = (): boolean => {
    const document = readWebAiDocument();
    const profile = document.profiles[document.active];
    if (!profile || !webAiKeyOf(profile.settings)) return false;
    return profile.settings.AI_PROVIDER === 'gemini' || profile.keyOrigin === openAIEndpointOf(profile.settings.OPENAI_API_URL);
};

type WebAiStore = { revision: number; refresh: () => void };
export const useWebAiSettingsStore = create<WebAiStore>(set => ({
    revision: 0, refresh: () => set(state => ({ revision: state.revision + 1 })),
}));

/** Persist one provider, leaving every other provider and its bound key intact. */
export const saveWebAiSettings = (settings: AiSettings): void => {
    const document = readWebAiDocument();
    const preset = resolveAiProviderPreset(settings);
    const next = { ...settings, AI_PROVIDER_PRESET: preset.id, USE_SYSTEM_PROXY_FOR_AI: false };
    document.active = preset.id;
    document.profiles[preset.id] = { settings: next, keyOrigin: openAIEndpointOf(next.OPENAI_API_URL) };
    setStoredString(WEB_AI_STORAGE_KEY, JSON.stringify(document));
    // Remove the legacy plaintext only after a successful write (quota errors preserve it).
    removeStoredKey(LEGACY_DEEPSEEK_STORAGE_KEY);
    useWebAiSettingsStore.getState().refresh();
};

export const clearWebAiKey = (id: string): void => {
    const document = readWebAiDocument();
    const profile = document.profiles[id];
    if (profile) {
        profile.settings.GEMINI_API_KEY = '';
        profile.settings.OPENAI_API_KEY = '';
        profile.keyOrigin = null;
    }
    setStoredString(WEB_AI_STORAGE_KEY, JSON.stringify(document));
    removeStoredKey(LEGACY_DEEPSEEK_STORAGE_KEY);
    useWebAiSettingsStore.getState().refresh();
};
