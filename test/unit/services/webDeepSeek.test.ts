// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    generateWebDeepSeekTheme,
    readStoredWebDeepSeekConfig,
    saveStoredWebDeepSeekConfig,
    segmentWebDeepSeekLyrics,
    testWebDeepSeekConnection,
} from '../../../src/services/webDeepSeek';

const config = {
    apiKey: 'test-deepseek-key',
    apiUrl: 'https://api.deepseek.com/v1',
    model: 'deepseek-flash',
};

const answer = (content: string, status = 200) => new Response(JSON.stringify({
    model: 'deepseek-flash',
    choices: [{ finish_reason: 'stop', message: { content } }],
}), {
    status,
    headers: { 'Content-Type': 'application/json' },
});

afterEach(() => {
    window.localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('browser DeepSeek client', () => {
    it('stores the user key in this browser and reads it back', () => {
        saveStoredWebDeepSeekConfig(config);
        expect(readStoredWebDeepSeekConfig()).toEqual(config);
    });

    it('tests the configured connection directly against the DeepSeek endpoint', async () => {
        const fetchMock = vi.fn().mockResolvedValue(answer('OK'));
        vi.stubGlobal('fetch', fetchMock);
        saveStoredWebDeepSeekConfig(config);

        const result = await testWebDeepSeekConnection(config);

        expect(result).toMatchObject({ ok: true, model: 'deepseek-flash', text: 'OK' });
        expect(fetchMock).toHaveBeenCalledWith('https://api.deepseek.com/v1/chat/completions', expect.objectContaining({
            method: 'POST',
            headers: expect.objectContaining({ Authorization: 'Bearer test-deepseek-key' }),
        }));
        const request = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(request).toMatchObject({
            model: 'deepseek-flash',
            thinking: { type: 'disabled' },
            stream: false,
        });
    });

    it('segments lyric lines with the shared lossless response parser', async () => {
        const fetchMock = vi.fn().mockResolvedValue(answer(JSON.stringify({ lines: [['hello ', 'world']] })));
        vi.stubGlobal('fetch', fetchMock);
        saveStoredWebDeepSeekConfig(config);

        await expect(segmentWebDeepSeekLyrics(['hello world'])).resolves.toEqual([['hello ', 'world']]);
    });

    it('generates and sanitizes a dual theme from DeepSeek JSON output', async () => {
        const theme = {
            light: {
                name: '春日微光',
                description: '像春风轻轻吹过耳边',
                backgroundColor: '#F5EBDD',
                primaryColor: '#352D35',
                accentColor: '#B45B63',
                secondaryColor: '#62545E',
                wordColors: [{ word: '春风', color: '#B45B63' }],
                lyricsIcons: ['Flower2'],
            },
            dark: {
                name: '夜色微光',
                description: '星光落在安静的夜里',
                backgroundColor: '#171827',
                primaryColor: '#F1EAF2',
                accentColor: '#D9A6C7',
                secondaryColor: '#C5B9CA',
                wordColors: [{ word: '春风', color: '#B45B63' }],
                lyricsIcons: ['Flower2'],
            },
        };
        const fetchMock = vi.fn().mockResolvedValue(answer(JSON.stringify(theme)));
        vi.stubGlobal('fetch', fetchMock);
        saveStoredWebDeepSeekConfig(config);

        const result = await generateWebDeepSeekTheme('春风吹过');

        expect(result.light.provider).toBe('DeepSeek');
        expect(result.dark.provider).toBe('DeepSeek');
        expect(result.light.backgroundColor).toBe('#f5ebdd');
        expect(fetchMock).toHaveBeenCalledWith('https://api.deepseek.com/v1/chat/completions', expect.objectContaining({
            method: 'POST',
        }));
        const request = JSON.parse(fetchMock.mock.calls[0][1].body);
        expect(request.response_format).toEqual({ type: 'json_object' });
    });
});
