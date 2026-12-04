import {
    buildSegmentationSourcePrompt,
    buildSegmentationSystemPrompt,
    parseSegmentationResponse,
} from '../../shared/lyricSegmentationPrompt.mjs';
import type { DualTheme } from '../types';
import { sanitizeDualTheme } from './themeSanitizer';

export type WebDeepSeekConfig = {
    apiKey: string;
    apiUrl: string;
    model: string;
};

export const WEB_DEEPSEEK_CONFIG_CHANGE_EVENT = 'folia:web-deepseek-config-change';
export const WEB_DEEPSEEK_STORAGE_KEY = 'folia_web_deepseek_ai_v1';
export const DEFAULT_DEEPSEEK_API_URL = 'https://api.deepseek.com';
export const DEFAULT_DEEPSEEK_MODEL = 'deepseek-flash';

const isBrowser = () => typeof window !== 'undefined';

const normalizeChatCompletionsUrl = (rawUrl: string): string => {
    const parsed = new URL(rawUrl.trim() || DEFAULT_DEEPSEEK_API_URL);
    if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname))) {
        throw new Error('API 地址必须使用 HTTPS（本机 localhost 除外）。');
    }
    if (parsed.username || parsed.password) {
        throw new Error('API 地址不能包含账号或密码。');
    }
    const path = parsed.pathname.replace(/\/+$/, '');
    if (!path || path === '/') {
        parsed.pathname = '/chat/completions';
    } else if (/\/v\d+$/.test(path)) {
        parsed.pathname = path + '/chat/completions';
    } else if (!path.endsWith('/chat/completions')) {
        parsed.pathname = path + '/chat/completions';
    }
    parsed.hash = '';
    return parsed.toString();
};

export const isValidWebDeepSeekApiUrl = (value: string): boolean => {
    try {
        normalizeChatCompletionsUrl(value);
        return true;
    } catch {
        return false;
    }
};

export const readStoredWebDeepSeekConfig = (): WebDeepSeekConfig | null => {
    if (!isBrowser()) return null;
    try {
        const raw = window.localStorage.getItem(WEB_DEEPSEEK_STORAGE_KEY);
        if (!raw) return null;
        const value = JSON.parse(raw) as Partial<WebDeepSeekConfig>;
        if (typeof value.apiKey !== 'string' || !value.apiKey.trim()) return null;
        return {
            apiKey: value.apiKey.trim(),
            apiUrl: typeof value.apiUrl === 'string' && value.apiUrl.trim() ? value.apiUrl.trim() : DEFAULT_DEEPSEEK_API_URL,
            model: typeof value.model === 'string' && value.model.trim() ? value.model.trim() : DEFAULT_DEEPSEEK_MODEL,
        };
    } catch {
        return null;
    }
};

export const hasStoredWebDeepSeekApiKey = (): boolean => Boolean(readStoredWebDeepSeekConfig());

export const saveStoredWebDeepSeekConfig = (config: WebDeepSeekConfig): void => {
    if (!isBrowser()) return;
    const next = {
        apiKey: config.apiKey.trim(),
        apiUrl: config.apiUrl.trim() || DEFAULT_DEEPSEEK_API_URL,
        model: config.model.trim() || DEFAULT_DEEPSEEK_MODEL,
    };
    if (next.apiKey) {
        // Browser BYOK: the credential stays in this origin's localStorage and is sent only to the configured API endpoint.
        window.localStorage.setItem(WEB_DEEPSEEK_STORAGE_KEY, JSON.stringify(next));
    } else {
        window.localStorage.removeItem(WEB_DEEPSEEK_STORAGE_KEY);
    }
    window.dispatchEvent(new Event(WEB_DEEPSEEK_CONFIG_CHANGE_EVENT));
};

const requestChatCompletion = async (
    config: WebDeepSeekConfig,
    messages: Array<{ role: 'system' | 'user'; content: string }>,
    options: { maxTokens?: number; json?: boolean; temperature?: number; signal?: AbortSignal } = {},
) => {
    let endpoint: string;
    try {
        endpoint = normalizeChatCompletionsUrl(config.apiUrl);
    } catch (error) {
        throw new Error(error instanceof Error ? error.message : 'DeepSeek API 地址无效。');
    }

    let response: Response;
    try {
        response = await fetch(endpoint, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                Authorization: 'Bearer ' + config.apiKey,
            },
            body: JSON.stringify({
                model: config.model || DEFAULT_DEEPSEEK_MODEL,
                messages,
                stream: false,
                max_tokens: options.maxTokens ?? 2048,
                thinking: { type: 'disabled' },
                ...(options.json ? { response_format: { type: 'json_object' } } : {}),
                ...(typeof options.temperature === 'number' ? { temperature: options.temperature } : {}),
            }),
            signal: options.signal ?? (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
                ? AbortSignal.timeout(120000)
                : undefined),
        });
    } catch (error) {
        if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
            throw new Error('DeepSeek 请求超时，请稍后重试。');
        }
        throw new Error('无法连接 DeepSeek API。请检查网络、API 地址以及服务商是否允许浏览器跨域请求（CORS）。');
    }

    const raw = await response.text();
    let payload: any = {};
    try {
        payload = raw ? JSON.parse(raw) : {};
    } catch {
        payload = {};
    }
    if (!response.ok) {
        const detail = typeof payload?.error?.message === 'string' ? payload.error.message : response.statusText;
        const safeDetail = String(detail || '请求失败').split(config.apiKey).join('[已隐藏]');
        throw Object.assign(new Error('DeepSeek API 请求失败（HTTP ' + response.status + '）：' + safeDetail), { status: response.status });
    }

    const choice = payload?.choices?.[0];
    const text = typeof choice?.message?.content === 'string' ? choice.message.content.trim() : '';
    if (!text) {
        if (choice?.finish_reason === 'length') throw new Error('DeepSeek 输出达到 token 上限，请提高输出预算或缩短输入。');
        throw new Error('DeepSeek 返回了空内容。');
    }
    if (choice?.finish_reason === 'length') {
        throw new Error('DeepSeek 输出被截断，请缩短输入后重试。');
    }
    return { text, model: typeof payload.model === 'string' ? payload.model : config.model, status: response.status };
};

export const testWebDeepSeekConnection = async (config: WebDeepSeekConfig): Promise<AiConnectionTestResult> => {
    const startedAt = Date.now();
    try {
        const result = await requestChatCompletion(config, [
            { role: 'system', content: 'Reply briefly and plainly.' },
            { role: 'user', content: 'Reply with OK only.' },
        ], { maxTokens: 32 });
        return { ok: true, status: result.status, durationMs: Date.now() - startedAt, model: result.model, text: result.text };
    } catch (error) {
        const status = typeof (error as any)?.status === 'number' ? (error as any).status : undefined;
        return {
            ok: false,
            status,
            durationMs: Date.now() - startedAt,
            error: error instanceof Error ? error.message : String(error),
            errorKind: status ? 'http' : 'network',
        };
    }
};

const THEME_SYSTEM_PROMPT = [
    'You are the visual theme designer for a music player. Read the supplied song lyrics or instrumental title and return one valid JSON object only.',
    'The JSON must contain light and dark theme objects. Each object must contain name, description, backgroundColor, primaryColor, accentColor, secondaryColor, wordColors, and lyricsIcons.',
    'Names must be concise Chinese names (10 Chinese characters or fewer). Descriptions must be one short, emotional Chinese sentence (15 to 30 Chinese characters), written from a listener perspective.',
    'Choose a distinctive light palette for light mode and a rich dark palette for dark mode. Do not use pure white or pure black by default. Keep primaryColor and secondaryColor highly readable against backgroundColor; accentColor must be clearly visible.',
    'Extract 10 to 20 meaningful emotion words that occur exactly in the source text. Each wordColors item must be an object with word and color (#RRGGBB). Do not invent words or include punctuation in Latin words. For very short instrumental titles, the exact title may be used.',
    'Return 3 to 5 valid Lucide React icon names in PascalCase in lyricsIcons. Use the same wordColors and lyricsIcons in both themes.',
    'Output JSON only, with no markdown fences or explanation. Example shape: {"light":{"name":"...","description":"...","backgroundColor":"#F5EBDD","primaryColor":"#352D35","accentColor":"#B45B63","secondaryColor":"#62545E","wordColors":[],"lyricsIcons":[]},"dark":{"name":"...","description":"...","backgroundColor":"#171827","primaryColor":"#F1EAF2","accentColor":"#D9A6C7","secondaryColor":"#C5B9CA","wordColors":[],"lyricsIcons":[]}}',
].join('\n');

export const generateWebDeepSeekTheme = async (
    lyricsText: string,
    options: { isPureMusic?: boolean; songTitle?: string } = {},
): Promise<DualTheme> => {
    const config = readStoredWebDeepSeekConfig();
    if (!config) throw new Error('DeepSeek API Key is not configured. 请先前往 AI 服务设置填写 API Key。');
    const snippet = lyricsText.slice(0, 2000);
    const source = [
        'Pure instrumental: ' + (options.isPureMusic ? 'yes' : 'no'),
        options.isPureMusic && options.songTitle ? 'Song title: ' + options.songTitle : '',
        'Source snippet:',
        snippet,
        'Return JSON only.',
    ].filter(Boolean).join('\n');
    const result = await requestChatCompletion(config, [
        { role: 'system', content: THEME_SYSTEM_PROMPT },
        { role: 'user', content: source },
    ], { maxTokens: 8192, json: true, temperature: 0.7 });
    let parsed: unknown;
    try {
        parsed = JSON.parse(result.text);
    } catch {
        throw new Error('DeepSeek 返回的主题不是有效 JSON。');
    }
    const theme = sanitizeDualTheme(parsed);
    theme.light.fontStyle = 'sans';
    theme.light.provider = 'DeepSeek';
    theme.dark.fontStyle = 'sans';
    theme.dark.provider = 'DeepSeek';
    return theme;
};

export const segmentWebDeepSeekLyrics = async (lines: string[], signal?: AbortSignal): Promise<unknown> => {
    const config = readStoredWebDeepSeekConfig();
    if (!config) throw new Error('DeepSeek API Key is not configured. 请先前往 AI 服务设置填写 API Key。');
    if (!Array.isArray(lines) || lines.length === 0) throw new Error('Missing lines');
    if (lines.length > 400) throw new Error('Too many lines');
    const result = await requestChatCompletion(config, [
        { role: 'system', content: buildSegmentationSystemPrompt() },
        { role: 'user', content: buildSegmentationSourcePrompt(lines) },
    ], { maxTokens: 8192, json: true, signal });
    try {
        const parsed = parseSegmentationResponse(result.text, lines);
        return parsed.boundaries;
    } catch (error) {
        throw new Error(error instanceof Error ? error.message : 'DeepSeek 歌词分词结果无法解析。');
    }
};
