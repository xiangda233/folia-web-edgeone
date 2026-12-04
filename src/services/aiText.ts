import type { DualTheme } from '../types';
import type { WebAiProvider } from './runtimeConfig';
import { applyStoredAnimationIntensityToDualTheme } from './themePreferences';
import { sanitizeDualTheme } from './themeSanitizer';
import { generateBrowserTheme, segmentBrowserLyrics, testBrowserAiConnection } from './ai/browserClient';
import { listBrowserAiModels } from './ai/browserModels';
import { BrowserAiError, resolveBrowserConnection } from './ai/browserConnection';
import { hasWebAiKey } from '../stores/useWebAiSettingsStore';
import type { AiSettings } from './ai/aiSettings';
export { AI_PROVIDER_PRESETS, inferAiProviderFromUrl, modelAlwaysThinks, resolveAiConnection, resolveAiProviderPreset, retiredModelHint } from '../../shared/ai/providerRegistry.mjs';
export type { AiSettings } from './ai/aiSettings';

// The one AI facade for settings, playback themes, word segmentation and OBS. Electron keeps its
// credential/IPC executor; browsers use the official adapters with local BYOK and direct fetch.
// No feature falls back to /api/generate-theme or /api/segment-lyrics deployment credentials.
export const isMissingAiApiKeyError = (error: unknown): boolean => {
    if (error instanceof BrowserAiError && error.kind === 'config') return true;
    const message = error instanceof Error ? error.message : String(error ?? '');
    return message === 'Server configuration error'
        || (/(?:openai_api_key|gemini_api_key|deepseek_api_key|api key)/i.test(message)
            && /(?:not configured|missing|configure)/i.test(message));
};

export const isValidBrowserAiSettings = (settings: AiSettings): boolean => {
    try { resolveBrowserConnection(settings); return true; } catch { return false; }
};

export const generateThemeFromLyrics = async (
    lyricsText: string,
    options?: { isPureMusic?: boolean; songTitle?: string },
): Promise<DualTheme> => {
    if (window.electron?.generateTheme) return sanitizeDualTheme(await window.electron.generateTheme(lyricsText, options));
    return applyStoredAnimationIntensityToDualTheme(await generateBrowserTheme(lyricsText, options));
};

// Kept for the existing OBS configuration contract; all web AI uses the active browser profile.
export interface ObsAiConfig { provider: WebAiProvider }
export const generateObsThemeFromLyrics = async (
    lyricsText: string,
    options: { isPureMusic?: boolean; songTitle?: string } | undefined,
    _aiConfig: ObsAiConfig,
    signal?: AbortSignal,
): Promise<DualTheme> => applyStoredAnimationIntensityToDualTheme(await generateBrowserTheme(lyricsText, options, signal));

export const isLyricSegmentationAiAvailable = (): boolean => typeof window !== 'undefined'
    && (Boolean(window.electron?.segmentLyrics) || (!window.electron && hasWebAiKey()));

export const requestLyricSegmentation = (lines: string[], signal?: AbortSignal): Promise<unknown> => (
    window.electron?.segmentLyrics ? window.electron.segmentLyrics(lines) : segmentBrowserLyrics(lines, signal)
);

export const canListAiModels = (): boolean => typeof window !== 'undefined'
    && (window.electron ? Boolean(window.electron.listAiModels) : typeof fetch === 'function');
export const fetchAiModels = (payload: AiConnectionTestPayload, signal?: AbortSignal): Promise<AiModelListResult> => (
    window.electron?.listAiModels ? window.electron.listAiModels(payload) : listBrowserAiModels(payload, signal)
);

export const canRunAiConnectionTest = (): boolean => typeof window !== 'undefined'
    && (window.electron ? Boolean(window.electron.testAiConnection) : typeof fetch === 'function');
export const runAiConnectionTest = (payload: AiConnectionTestPayload, signal?: AbortSignal): Promise<AiConnectionTestResult> => (
    window.electron?.testAiConnection ? window.electron.testAiConnection(payload) : testBrowserAiConnection(payload, signal)
);
