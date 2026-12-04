// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultAiSettings, saveWebAiSettings, readWebAiDocument, readWebAiSettings, clearWebAiKey, hasWebAiKey, WEB_AI_STORAGE_KEY } from '../../../src/stores/useWebAiSettingsStore';
import { generateThemeFromLyrics, requestLyricSegmentation, runAiConnectionTest, fetchAiModels, generateObsThemeFromLyrics } from '../../../src/services/aiText';
import i18n from '../../../src/i18n/config';
import { isMissingAiApiKeyError } from '../../../src/services/aiText';
import { BrowserAiError, withBrowserAiDeadline } from '../../../src/services/ai/browserConnection';
import { readCompatibleStream } from '../../../src/services/ai/browserResponse';
import { resetLearnedAttempts } from '../../../shared/ai/attemptRunner.mjs';
import { resetOpenAICompatibleCapabilities } from '../../../shared/openAICompatibleRequest.mjs';
import { buildThemeSystemPrompt, THEME_JSON_SCHEMA } from '../../../shared/ai/themeDefinition.mjs';

// Protocol tests use mocked HTTP responses. They do not claim to verify a paid provider account.
const KEY = 'test-browser-secret';
const theme = {
    light: { name: '清晨', description: '光落在窗边', backgroundColor: '#f3eee1', primaryColor: '#223344', accentColor: '#bb4455', secondaryColor: '#445566', wordColors: [{ word: '光', color: '#bb4455' }], lyricsIcons: ['Sun'] },
    dark: { name: '深夜', description: '星光陪我入眠', backgroundColor: '#112233', primaryColor: '#f3eee1', accentColor: '#ee99aa', secondaryColor: '#ccddee', wordColors: [{ word: '光', color: '#bb4455' }], lyricsIcons: ['Sun'] },
};
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
const compatible = (content: unknown) => json({ model: 'test-model', choices: [{ finish_reason: 'stop', message: { content: typeof content === 'string' ? content : JSON.stringify(content) } }] });
const profile = (id: string) => {
    const settings = defaultAiSettings(id);
    settings[settings.AI_PROVIDER === 'gemini' ? 'GEMINI_API_KEY' : 'OPENAI_API_KEY'] = KEY;
    if (id === 'custom') { settings.OPENAI_API_URL = 'https://custom.example/v1'; settings.OPENAI_API_MODEL = 'my-model'; }
    return settings;
};
afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks(); resetLearnedAttempts(); resetOpenAICompatibleCapabilities(); delete window.electron; });

describe('isolated browser AI profiles', () => {
    it('persists provider settings across reads and keeps other provider credentials', () => {
        const deepseek = { ...profile('deepseek'), OPENAI_API_TEMPERATURE: '1.2', OPENAI_API_STREAM: true };
        saveWebAiSettings(deepseek);
        saveWebAiSettings(profile('gemini'));
        expect(readWebAiDocument().profiles.deepseek!.settings).toEqual(deepseek);
        expect(readWebAiSettings().AI_PROVIDER).toBe('gemini');
        saveWebAiSettings(deepseek);
        expect(readWebAiSettings()).toEqual(deepseek);
        clearWebAiKey('deepseek');
        expect(hasWebAiKey()).toBe(false);
        expect(readWebAiDocument().profiles.gemini!.settings.GEMINI_API_KEY).toBe(KEY);
    });
    it('keeps stored credentials when storage writes fail', () => {
        saveWebAiSettings(profile('deepseek'));
        vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new DOMException('quota'); });
        expect(() => saveWebAiSettings(profile('openai'))).toThrow();
        expect(readWebAiSettings().AI_PROVIDER_PRESET).toBe('deepseek');
    });
    it('handles malformed storage without mutating it', () => {
        localStorage.setItem(WEB_AI_STORAGE_KEY, '{broken');
        expect(hasWebAiKey()).toBe(false);
        expect(localStorage.getItem(WEB_AI_STORAGE_KEY)).toBe('{broken');
    });
    it.each(['zh-CN', 'in'])('recognizes a missing key after translating the error to %s', async language => {
        await i18n.changeLanguage(language);
        try {
            const error = new BrowserAiError('AI API Key is not configured in settings.', 'config');
            expect(error.message).toBe(i18n.t('options.webAiError_missingKey'));
            expect(isMissingAiApiKeyError(error)).toBe(true);
        } finally { await i18n.changeLanguage('en'); }
    });
    it('does not reuse a saved key after changing the custom origin', async () => {
        saveWebAiSettings(profile('custom'));
        const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
        const result = await runAiConnectionTest({ provider: 'openai', presetId: 'custom', apiKey: '', apiUrl: 'https://different.example/v1', model: 'm' });
        expect(result).toMatchObject({ ok: false, errorKind: 'config' });
        expect(fetch).not.toHaveBeenCalled();
    });
});

describe('official provider protocol reuse in browsers', () => {
    it.each(['openai', 'deepseek', 'kimi', 'glm', 'qwen', 'tencentcloud', 'mimo', 'custom'])('%s builds its official Chat Completions request', async id => {
        const settings = profile(id); saveWebAiSettings(settings);
        const fetch = vi.fn().mockResolvedValue(compatible(theme)); vi.stubGlobal('fetch', fetch);
        const output = await generateThemeFromLyrics('光落在窗边');
        const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
        const body = JSON.parse(String(init.body));
        expect(url).toContain('/chat/completions');
        expect(init.headers).toMatchObject({ Authorization: 'Bearer ' + KEY });
        expect(init.credentials).toBe('omit'); expect(init.redirect).toBe('error');
        expect(body.messages[0].content).toBe(buildThemeSystemPrompt(true));
        expect(body.messages[1].content).toContain('Pure instrumental: no');
        if (id === 'openai') expect(body.response_format.json_schema.schema).toEqual(THEME_JSON_SCHEMA);
        expect(output.light.wordColors).toEqual(theme.light.wordColors);
        expect(output.dark.lyricsIcons).toEqual(['Sun']);
        expect(JSON.stringify(output)).not.toContain(KEY);
    });
    it('accepts the official OpenAI text-block response shape', async () => {
        saveWebAiSettings(profile('openai'));
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ choices: [{ finish_reason: 'stop', message: { content: [{ type: 'text', text: JSON.stringify(theme) }] } }] })));
        expect((await generateThemeFromLyrics('光')).light.name).toBe('清晨');
    });
    it('uses native Anthropic headers, schema and response blocks', async () => {
        saveWebAiSettings(profile('anthropic'));
        const fetch = vi.fn().mockResolvedValue(json({ model: 'claude-test', stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(theme) }] })); vi.stubGlobal('fetch', fetch);
        await generateThemeFromLyrics('光');
        const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
        expect(url).toBe('https://api.anthropic.com/v1/messages');
        expect(init.headers).toMatchObject({ 'x-api-key': KEY, 'anthropic-dangerous-direct-browser-access': 'true' });
        const body = JSON.parse(String(init.body));
        expect(body.output_config.format.type).toBe('json_schema');
        expect(body).not.toHaveProperty('response_format');
        expect(body.system).toBe(buildThemeSystemPrompt(true));
    });
    it('uses native Gemini schemas and excludes thought summaries', async () => {
        saveWebAiSettings(profile('gemini'));
        const fetch = vi.fn().mockResolvedValue(json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ thought: true, text: 'do not parse this' }, { text: JSON.stringify(theme) }] } }] })); vi.stubGlobal('fetch', fetch);
        expect((await generateThemeFromLyrics('光')).light.name).toBe('清晨');
        const [url, init] = fetch.mock.calls[0] as [string, RequestInit];
        expect(url).toContain(':generateContent'); expect(url).not.toContain(KEY);
        expect(init.headers).toMatchObject({ 'x-goog-api-key': KEY });
        expect(JSON.parse(String(init.body)).generationConfig.responseSchema.type).toBe('OBJECT');
    });
    it('normalizes the official Gemini models/ prefix before selecting model-specific attempts', async () => {
        saveWebAiSettings({ ...profile('gemini'), GEMINI_API_MODEL: 'models/gemini-3-flash-preview' });
        const fetch = vi.fn().mockResolvedValue(json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ lines: [['hello']] }) }] } }] }));
        vi.stubGlobal('fetch', fetch);
        await requestLyricSegmentation(['hello']);
        expect(fetch.mock.calls[0][0]).toBe('https://generativelanguage.googleapis.com/v1beta/models/gemini-3-flash-preview:generateContent');
        expect(JSON.parse(String(fetch.mock.calls[0][1].body)).generationConfig.thinkingConfig).toEqual({ thinkingBudget: 0 });
    });
    it('uses the official segmentation parser and preserves source text', async () => {
        saveWebAiSettings(profile('deepseek'));
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(compatible({ lines: [['hello ', 'world']] })));
        await expect(requestLyricSegmentation(['hello world'])).resolves.toEqual([['hello ', 'world']]);
    });
    it('sends temperature and stream according to the selected adapter', async () => {
        saveWebAiSettings({ ...profile('deepseek'), OPENAI_API_TEMPERATURE: '0', OPENAI_API_STREAM: true });
        const fetch = vi.fn().mockResolvedValue(compatible(theme)); vi.stubGlobal('fetch', fetch);
        await generateThemeFromLyrics('光');
        expect(JSON.parse(String(fetch.mock.calls[0][1].body))).toMatchObject({ temperature: 0, stream: true });
    });
    it('uses the official 0.7 temperature default when the NumberField is cleared', async () => {
        saveWebAiSettings({ ...profile('deepseek'), OPENAI_API_TEMPERATURE: '' });
        const fetch = vi.fn().mockResolvedValue(compatible(theme)); vi.stubGlobal('fetch', fetch);
        await generateThemeFromLyrics('光');
        expect(JSON.parse(String(fetch.mock.calls[0][1].body)).temperature).toBe(0.7);
    });
    it('tests an unsaved key and model without changing storage', async () => {
        const fetch = vi.fn().mockResolvedValue(compatible('hello')); vi.stubGlobal('fetch', fetch);
        const result = await runAiConnectionTest({ provider: 'openai', presetId: 'custom', apiKey: KEY, apiUrl: 'https://custom.example/v1', model: 'unsaved-model' });
        expect(result).toMatchObject({ ok: true, text: 'hello' });
        expect(JSON.parse(String(fetch.mock.calls[0][1].body)).model).toBe('unsaved-model');
        expect(localStorage.getItem(WEB_AI_STORAGE_KEY)).toBeNull();
    });
    it('does not send OBS requests to deployment routes without a local key', async () => {
        const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
        await expect(generateObsThemeFromLyrics('光', {}, { provider: 'openai' })).rejects.toThrow('API Key is not configured');
        expect(fetch).not.toHaveBeenCalled();
    });
    it('redacts keys from error responses and successful test replies', async () => {
        const payload = { provider: 'openai' as const, presetId: 'custom', apiKey: KEY, apiUrl: 'https://custom.example/v1', model: 'm' };
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ error: { message: KEY } }, 401)));
        expect(JSON.stringify(await runAiConnectionTest(payload))).not.toContain(KEY);
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(compatible('reflected ' + KEY)));
        expect(JSON.stringify(await runAiConnectionTest(payload))).not.toContain(KEY);
    });
    it('reports CORS/network failures separately from provider HTTP errors', async () => {
        const payload = { provider: 'openai' as const, presetId: 'custom', apiKey: KEY, apiUrl: 'https://custom.example/v1', model: 'm' };
        vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('Failed to fetch')));
        expect(await runAiConnectionTest(payload)).toMatchObject({ ok: false, errorKind: 'network', error: expect.stringContaining('CORS') });
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json({ error: { message: 'wrong key' } }, 401)));
        expect(await runAiConnectionTest(payload)).toMatchObject({ ok: false, errorKind: 'http', status: 401 });
    });
    it.each(['http://remote.example/v1', 'https://u:p@custom.example/v1', 'https://custom.example/v1?key=secret', 'https://custom.example/v1#secret'])('rejects an unsafe endpoint %s before sending', async apiUrl => {
        const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
        expect(await runAiConnectionTest({ provider: 'openai', presetId: 'custom', apiKey: KEY, apiUrl, model: 'm' })).toMatchObject({ ok: false, errorKind: 'invalid' });
        expect(fetch).not.toHaveBeenCalled();
    });
    it('keeps authentication and rate limits from triggering parameter retries', async () => {
        const fetch = vi.fn().mockResolvedValue(json({ error: { message: 'rate limited' } }, 429)); vi.stubGlobal('fetch', fetch);
        await runAiConnectionTest({ provider: 'openai', presetId: 'deepseek', apiKey: KEY, apiUrl: 'https://api.deepseek.com', model: 'deepseek-flash' });
        expect(fetch).toHaveBeenCalledTimes(1);
    });
});

describe('browser catalogue and streaming IO', () => {
    it('pages official model catalogues and redacts reflected credentials', async () => {
        const fetch = vi.fn().mockResolvedValueOnce(json({ data: [{ id: 'a', display_name: 'reflected ' + KEY }], has_more: true, last_id: 'a' }))
            .mockResolvedValueOnce(json({ data: [{ id: 'b' }, { id: KEY }], has_more: false })); vi.stubGlobal('fetch', fetch);
        const result = await fetchAiModels({ provider: 'openai', presetId: 'custom', apiKey: KEY, apiUrl: 'https://custom.example/v1', model: '' });
        expect(result).toMatchObject({ ok: true, models: [{ id: 'a' }, { id: 'b' }] });
        expect(JSON.stringify(result)).not.toContain(KEY);
        expect(fetch.mock.calls[1][0]).toContain('after=a');
    });
    it('uses suggestions and manual input when the official adapter has no catalogue', async () => {
        const fetch = vi.fn(); vi.stubGlobal('fetch', fetch);
        const result = await fetchAiModels({ provider: 'openai', presetId: 'glm', apiKey: KEY, apiUrl: 'https://open.bigmodel.cn/api/paas/v4' });
        expect(result).toMatchObject({ ok: false, errorKind: 'empty', suggestedModels: expect.any(Array) });
        expect(fetch).not.toHaveBeenCalled();
    });
    it('parses fragmented SSE and ignores reasoning text', async () => {
        const text = 'data: {"choices":[{"delta":{"reasoning_content":"hidden","content":"你"}}]}\r\n\r\ndata: {"choices":[{"delta":{"content":"好"},"finish_reason":"stop"}]}\r\n\r\ndata: [DONE]\r\n\r\n';
        const bytes = new TextEncoder().encode(text);
        const body = new ReadableStream<Uint8Array>({ start(controller) { for (const value of bytes) controller.enqueue(new Uint8Array([value])); controller.close(); } });
        const result = await readCompatibleStream(new Response(body, { headers: { 'Content-Type': 'text/event-stream' } }), new AbortController().signal);
        expect(result.choices?.[0].message?.content).toBe('你好');
    });
    it('retains streamed content refusal and never calls it a successful empty connection', async () => {
        const stream = 'data: {"choices":[{"delta":{"refusal":"rejected"},"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n';
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })));
        const result = await runAiConnectionTest({ provider: 'openai', presetId: 'openai', apiUrl: 'https://api.openai.com/v1', apiKey: KEY, model: 'test-model', stream: true });
        expect(result).toMatchObject({ ok: false, errorKind: 'invalid' });
    });
    it('rejects truncated streams rather than applying partial themes', async () => {
        await expect(readCompatibleStream(new Response('data: {"choices":[{"delta":{"content":"{"}}]}\n\n', { headers: { 'Content-Type': 'text/event-stream' } }), new AbortController().signal)).rejects.toThrow('Incomplete');
    });
    it('cancels a pending browser request', async () => {
        saveWebAiSettings(profile('deepseek'));
        let signalStarted: () => void = () => undefined;
        const started = new Promise<void>(resolve => { signalStarted = resolve; });
        vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
            signalStarted(); init.signal?.addEventListener('abort', () => reject(new DOMException('cancelled', 'AbortError')), { once: true });
        }));
        const controller = new AbortController();
        const request = requestLyricSegmentation(['hello'], controller.signal);
        const rejected = expect(request).rejects.toMatchObject({ name: 'AbortError' });
        await started; controller.abort(); await rejected;
    });
    it('times out even when an external cancellation signal is present', async () => {
        vi.useFakeTimers();
        const operation = withBrowserAiDeadline(new AbortController().signal, 100, signal => new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason))));
        const rejected = expect(operation).rejects.toMatchObject({ kind: 'timeout' });
        await vi.advanceTimersByTimeAsync(100); await rejected;
    });
});
