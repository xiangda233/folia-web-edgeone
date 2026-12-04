import { getAiAdapter, resolveAiConnection } from '../../../shared/ai/providerRegistry.mjs';
import { openAIEndpointOf } from '../../utils/openAIEndpoint';
import { readWebAiDocument, webAiKeyOf } from '../../stores/useWebAiSettingsStore';
import { translateBrowserAiError } from './browserErrors';
import type { AiSettings } from './aiSettings';

// Browser-only IO lives together; all provider policy stays in the official shared registry.
export class BrowserAiError extends Error {
    constructor(message: string, public kind: 'invalid' | 'config' | 'timeout' | 'network' | 'http', public status?: number) {
        super(translateBrowserAiError(message));
        this.name = 'BrowserAiError';
    }
}

export const redactAiText = (text: string, key: string): string => {
    let result = text;
    for (const secret of new Set([key, encodeURIComponent(key), JSON.stringify(key).slice(1, -1)])) {
        if (secret) result = result.split(secret).join('[redacted]');
    }
    return result;
};

export const validateBrowserAiUrl = (value: string): URL => {
    let url: URL;
    try { url = new URL(value); } catch { throw new BrowserAiError('Invalid AI API URL.', 'invalid'); }
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
        throw new BrowserAiError('AI API URL must use HTTPS (localhost may use HTTP).', 'invalid');
    }
    if (url.username || url.password || url.search || url.hash) {
        throw new BrowserAiError('AI API URL must have no credentials, query parameters or fragment.', 'invalid');
    }
    if (typeof window !== 'undefined' && window.location.origin === url.origin) {
        throw new BrowserAiError('Choose a provider endpoint; AI keys are not sent to this Folia site.', 'invalid');
    }
    return url;
};

export const resolveBrowserConnection = (settings: AiSettings) => {
    const connection = resolveAiConnection(settings);
    if (connection.protocol === 'gemini') connection.model = connection.model.replace(/^models\//, '');
    const adapter = getAiAdapter(connection.adapterId);
    if (!adapter) throw new BrowserAiError('Unknown AI provider.', 'invalid');
    if (connection.presetId === 'custom' && !connection.apiUrl.trim()) throw new BrowserAiError('API URL is required for a custom AI provider.', 'invalid');
    if (!connection.model || connection.model.length > 256 || /[\s\u0000-\u001f]/.test(connection.model)) {
        throw new BrowserAiError('Choose a valid AI model.', 'invalid');
    }
    const base = connection.apiUrl || adapter.endpoints[0]?.baseUrl;
    const url = validateBrowserAiUrl(base);
    const apiKey = webAiKeyOf(settings).trim();
    if (!apiKey) throw new BrowserAiError('AI API Key is not configured in settings.', 'config');
    if (apiKey.length > 4096 || /[\r\n]/.test(apiKey)) throw new BrowserAiError('Invalid API key.', 'invalid');
    if (url.toString().includes(apiKey)) throw new BrowserAiError('API key must not appear in the API URL.', 'invalid');
    if (adapter.protocol === 'gemini') {
        url.pathname = url.pathname.replace(/\/+$/, '') + '/models/' + connection.model.replace(/^models\//, '') + ':generateContent';
    } else {
        const path = url.pathname.replace(/\/+$/, '').replace(/\/(?:chat\/completions|messages|models)$/, '') || '/v1';
        url.pathname = path + (adapter.protocol === 'anthropic' ? '/messages' : '/chat/completions');
    }
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (adapter.protocol === 'gemini') headers['x-goog-api-key'] = apiKey;
    else if (adapter.protocol === 'anthropic') {
        headers['x-api-key'] = apiKey;
        headers['anthropic-version'] = '2023-06-01';
        headers['anthropic-dangerous-direct-browser-access'] = 'true';
    } else headers.Authorization = 'Bearer ' + apiKey;
    return { connection, adapter, url, apiKey, headers };
};

/** A typed replacement wins. A saved key is reused only for its own provider and origin. */
export const settingsForBrowserForm = (payload: AiConnectionTestPayload): AiSettings => {
    const document = readWebAiDocument();
    const id = payload.presetId || (payload.provider === 'gemini' ? 'gemini' : 'custom');
    const saved = document.profiles[id];
    const matching = payload.provider === 'gemini' || (saved?.keyOrigin === openAIEndpointOf(payload.apiUrl || ''));
    const key = payload.apiKey.trim() || (matching && saved ? webAiKeyOf(saved.settings) : '');
    return {
        AI_PROVIDER: payload.provider, AI_PROVIDER_PRESET: id,
        GEMINI_API_KEY: payload.provider === 'gemini' ? key : '', GEMINI_API_MODEL: payload.model || '',
        OPENAI_API_KEY: payload.provider === 'openai' ? key : '', OPENAI_API_URL: payload.apiUrl || '',
        OPENAI_API_MODEL: payload.model || '', OPENAI_API_TEMPERATURE: String(payload.temperature ?? '0.7'),
        OPENAI_API_STREAM: payload.stream === true, USE_SYSTEM_PROXY_FOR_AI: false,
    };
};

/** One deadline covers fetch, retries and body consumption, including an otherwise idle stream. */
export const withBrowserAiDeadline = async <T>(signal: AbortSignal | undefined, timeoutMs: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> => {
    const controller = new AbortController();
    const state = { timedOut: false };
    const cancel = () => controller.abort();
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    const timer = setTimeout(() => { state.timedOut = true; controller.abort(); }, timeoutMs);
    try {
        return await run(controller.signal);
    } catch (error) {
        if (signal?.aborted) throw new DOMException('AI request cancelled', 'AbortError');
        if (state.timedOut) throw new BrowserAiError('AI request timed out.', 'timeout');
        if (error instanceof BrowserAiError) throw error;
        if (error instanceof SyntaxError || error instanceof RangeError) throw new BrowserAiError('Invalid or oversized AI response.', 'invalid');
        throw new BrowserAiError('Network or browser CORS failure. Check the endpoint, network and provider browser-access policy.', 'network');
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', cancel);
    }
};
