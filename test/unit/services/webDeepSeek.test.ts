// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultAiSettings, readWebAiSettings, saveWebAiSettings, hasWebAiKey, clearWebAiKey, LEGACY_DEEPSEEK_STORAGE_KEY, WEB_AI_STORAGE_KEY } from '../../../src/stores/useWebAiSettingsStore';
import { generateThemeFromLyrics, requestLyricSegmentation, runAiConnectionTest } from '../../../src/services/aiText';

// Regression coverage for the published DeepSeek-only credential format, now using official AI.
const legacy = { apiKey: 'test-deepseek-key', apiUrl: 'https://api.deepseek.com/v1', model: 'deepseek-flash' };
const answer = (content: string) => new Response(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content } }] }));
afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
describe('legacy browser DeepSeek migration', () => {
    it('reads the published key without losing it and migrates only after successful save', () => {
        localStorage.setItem(LEGACY_DEEPSEEK_STORAGE_KEY, JSON.stringify(legacy));
        expect(hasWebAiKey()).toBe(true);
        expect(readWebAiSettings().OPENAI_API_KEY).toBe(legacy.apiKey);
        expect(localStorage.getItem(WEB_AI_STORAGE_KEY)).toBeNull();
        saveWebAiSettings(readWebAiSettings());
        expect(localStorage.getItem(LEGACY_DEEPSEEK_STORAGE_KEY)).toBeNull();
        expect(readWebAiSettings().OPENAI_API_KEY).toBe(legacy.apiKey);
    });
    it('tests the migrated configuration directly against DeepSeek', async () => {
        localStorage.setItem(LEGACY_DEEPSEEK_STORAGE_KEY, JSON.stringify(legacy));
        const fetch = vi.fn().mockResolvedValue(answer('OK')); vi.stubGlobal('fetch', fetch);
        expect(await runAiConnectionTest({ provider: 'openai', presetId: 'deepseek', apiKey: '', apiUrl: legacy.apiUrl, model: legacy.model })).toMatchObject({ ok: true, text: 'OK' });
        expect(fetch.mock.calls[0][0]).toBe('https://api.deepseek.com/v1/chat/completions');
    });
    it('keeps the shared lossless segmentation parser after migration', async () => {
        localStorage.setItem(LEGACY_DEEPSEEK_STORAGE_KEY, JSON.stringify(legacy));
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(answer(JSON.stringify({ lines: [['hello ', 'world']] }))));
        await expect(requestLyricSegmentation(['hello world'])).resolves.toEqual([['hello ', 'world']]);
    });
    it('generates a sanitized dual theme through the official provider instead of the old prompt', async () => {
        localStorage.setItem(LEGACY_DEEPSEEK_STORAGE_KEY, JSON.stringify(legacy));
        const theme = { name: '春日', backgroundColor: '#F5EBDD', primaryColor: '#352D35', accentColor: '#B45B63', secondaryColor: '#62545E', wordColors: [], lyricsIcons: [] };
        const fetch = vi.fn().mockResolvedValue(answer(JSON.stringify({ light: theme, dark: theme }))); vi.stubGlobal('fetch', fetch);
        const result = await generateThemeFromLyrics('春风');
        expect(result.light.provider).toBe('DeepSeek');
        expect(result.light.backgroundColor).toBe('#f5ebdd');
        expect(JSON.parse(String(fetch.mock.calls[0][1].body)).messages[0].content).toContain('COLOR & THEME GENERATION WORKFLOW');
    });
    it('clears the old key so it is not revived after refresh', () => {
        localStorage.setItem(LEGACY_DEEPSEEK_STORAGE_KEY, JSON.stringify(legacy));
        clearWebAiKey('deepseek'); expect(hasWebAiKey()).toBe(false);
        expect(localStorage.getItem(LEGACY_DEEPSEEK_STORAGE_KEY)).toBeNull();
    });
    it('migrates a custom legacy endpoint to its actual provider and clears it permanently', () => {
        localStorage.setItem(LEGACY_DEEPSEEK_STORAGE_KEY, JSON.stringify({ ...legacy, apiUrl: 'https://custom.example/v1' }));
        expect(readWebAiSettings().AI_PROVIDER_PRESET).toBe('custom');
        expect(hasWebAiKey()).toBe(true);
        clearWebAiKey('custom');
        expect(localStorage.getItem(LEGACY_DEEPSEEK_STORAGE_KEY)).toBeNull();
        expect(hasWebAiKey()).toBe(false);
    });
    it('retains the old key if migration hits a quota error', () => {
        localStorage.setItem(LEGACY_DEEPSEEK_STORAGE_KEY, JSON.stringify(legacy));
        vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('quota'); });
        expect(() => saveWebAiSettings(defaultAiSettings('gemini'))).toThrow('quota');
        expect(localStorage.getItem(LEGACY_DEEPSEEK_STORAGE_KEY)).not.toBeNull();
    });
});
