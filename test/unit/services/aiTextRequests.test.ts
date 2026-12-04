import { createRequire } from 'node:module';
import i18n from '../../../src/i18n/config';
import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import {
    generateObsThemeFromLyrics,
    generateThemeFromLyrics,
    isMissingAiApiKeyError,
} from '@/services/aiText';
import { segmentLyricsWithAi } from '@/services/lyricSegmentationAi';

// test/unit/services/aiTextRequests.test.ts
// What the window sends for each AI ask (a theme from lyrics, a lyric segmentation), on each way
// out: the desktop bridge and browser-local DeepSeek on web. The OBS overlay keeps its deployment
// route as a fallback. Recorded with a fake bridge and a fake fetch; no request leaves the test. The
// third ask, the connection test, is in
// test/unit/settings/aiConnectionTestBridge.test.ts.

const mainProcessClient = createRequire(import.meta.url)('../../../electron/aiTextClient.cjs');

const THEME_ANSWER = {
    light: { name: 'Dawn', backgroundColor: '#FFF8E7', primaryColor: '#1f2937', accentColor: '#e11d48', secondaryColor: '#475569' },
    dark: { name: 'Night', backgroundColor: '#101820', primaryColor: '#f1f5f9', accentColor: '#fb7185', secondaryColor: '#cbd5e1' },
};

type RecordedRequest = { url: string; init: RequestInit };

/** Replaces the global fetch with one that records every request and answers with `answer`. */
const recordFetch = (answer: () => Response): RecordedRequest[] => {
    const requests: RecordedRequest[] = [];
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
        requests.push({ url, init });
        return answer();
    });
    return requests;
};

const jsonAnswer = (body: unknown, status = 200) => () => new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
});

/** The web page: a stored animation intensity and, when requested, a browser-local DeepSeek key. */
const stubWebWindow = (aiProvider: 'gemini' | 'openai', extra: Record<string, unknown> = {}, withDeepSeek = false) => {
    vi.stubGlobal('window', {
        __FOLIA_RUNTIME_CONFIG__: { aiProvider },
        location: { origin: 'https://folia.example' },
        localStorage: {
            getItem: (key: string) => {
                if (key === 'theme_animation_intensity') return 'calm';
                if (key === 'folia_web_deepseek_ai_v1' && withDeepSeek) {
                    return JSON.stringify({ apiKey: 'test-deepseek-key', apiUrl: 'https://api.deepseek.com', model: 'deepseek-flash' });
                }
                return null;
            },
        },
        ...extra,
    });
    vi.stubGlobal('localStorage', window.localStorage);
};

beforeEach(async () => { await i18n.changeLanguage('en'); });

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
});

describe('a theme from lyrics', () => {
    it('goes through the desktop bridge when there is one, and sends nothing to a web route', async () => {
        const generateTheme = vi.fn().mockResolvedValue(THEME_ANSWER);
        vi.stubGlobal('window', { electron: { generateTheme } });
        const requests = recordFetch(jsonAnswer({}));

        const theme = await generateThemeFromLyrics('la la la', { isPureMusic: false, songTitle: 'Song' });

        expect(generateTheme).toHaveBeenCalledTimes(1);
        expect(generateTheme).toHaveBeenCalledWith('la la la', { isPureMusic: false, songTitle: 'Song' });
        expect(requests).toEqual([]);
        expect(theme).toMatchObject({
            light: { name: 'Dawn', backgroundColor: '#fff8e7', animationIntensity: 'normal' },
            dark: { name: 'Night', backgroundColor: '#101820', animationIntensity: 'normal' },
        });
    });

    it('on the web sends the theme request directly to DeepSeek with the browser-stored key', async () => {
        stubWebWindow('gemini', {}, true);
        const requests = recordFetch(jsonAnswer({
            model: 'deepseek-flash',
            choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(THEME_ANSWER) } }],
        }));

        const theme = await generateThemeFromLyrics('la la la', { isPureMusic: true, songTitle: 'Song' });

        expect(requests).toHaveLength(1);
        expect(requests[0].url).toBe('https://api.deepseek.com/v1/chat/completions');
        expect(requests[0].init).toMatchObject({
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-deepseek-key' },
        });
        const body = JSON.parse(String(requests[0].init.body));
        expect(body).toMatchObject({
            model: 'deepseek-flash',
            thinking: { type: 'disabled' },
            response_format: { type: 'json_object' },
        });
        expect(body.messages[1].content).toContain('Pure instrumental: yes');
        expect(theme).toMatchObject({
            light: { name: 'Dawn', backgroundColor: '#fff8e7', animationIntensity: 'calm', provider: 'DeepSeek' },
            dark: { name: 'Night', backgroundColor: '#101820', animationIntensity: 'calm', provider: 'DeepSeek' },
        });
    });

    it('on the web requires a browser-stored DeepSeek key and does not send the key to a Folia route', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        stubWebWindow('gemini');
        const requests = recordFetch(jsonAnswer({}));

        await expect(generateThemeFromLyrics('la la la')).rejects.toThrow('AI API Key is not configured');
        expect(requests).toEqual([]);
    });

    it('fails with the bridge\'s own error on the desktop', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const failure = new Error('Error invoking remote method \'generate-theme\': Error: GEMINI_API_KEY is not configured in settings');
        vi.stubGlobal('window', { electron: { generateTheme: vi.fn().mockRejectedValue(failure) } });

        await expect(generateThemeFromLyrics('la la la')).rejects.toBe(failure);
    });
});

describe('a theme for the OBS overlay', () => {
    it.each(['gemini', 'openai'] as const)('uses browser BYOK regardless of the old %s deployment setting', async provider => {
        stubWebWindow('gemini', {}, true);
        const requests = recordFetch(jsonAnswer({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(THEME_ANSWER) } }] }));
        const theme = await generateObsThemeFromLyrics('la la la', { songTitle: 'Song' }, { provider });
        expect(requests.map(request => request.url)).toEqual(['https://api.deepseek.com/v1/chat/completions']);
        expect(JSON.parse(String(requests[0].init.body)).messages[1].content).toContain('Source snippet:');
        expect(theme.light.name).toBe('Dawn');
    });
    it('never uses the desktop bridge in an OBS browser context', async () => {
        const generateTheme = vi.fn();
        stubWebWindow('gemini', { electron: { generateTheme } }, true);
        const requests = recordFetch(jsonAnswer({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(THEME_ANSWER) } }] }));
        await generateObsThemeFromLyrics('la', undefined, { provider: 'gemini' });
        expect(generateTheme).not.toHaveBeenCalled();
        expect(requests[0].url).toContain('api.deepseek.com');
    });
    it('does not contact a deployment route when this browser has no key', async () => {
        stubWebWindow('openai');
        const requests = recordFetch(jsonAnswer(THEME_ANSWER));
        await expect(generateObsThemeFromLyrics('la', undefined, { provider: 'openai' })).rejects.toThrow('API Key is not configured');
        expect(requests).toEqual([]);
    });
    it('reports provider HTTP and malformed responses', async () => {
        stubWebWindow('openai', {}, true);
        recordFetch(jsonAnswer({ error: 'upstream unavailable' }, 503));
        await expect(generateObsThemeFromLyrics('la', undefined, { provider: 'openai' })).rejects.toThrow('HTTP 503');
        recordFetch(() => new Response('<html>bad gateway</html>'));
        await expect(generateObsThemeFromLyrics('la', undefined, { provider: 'openai' })).rejects.toThrow('Invalid');
    });
});

describe('a lyric segmentation', () => {
    it('goes through the desktop bridge when there is one, and sends nothing to a web route', async () => {
        const segmentLyrics = vi.fn().mockResolvedValue([['la ', 'la'], ['do ', 're']]);
        vi.stubGlobal('window', { electron: { segmentLyrics } });
        const requests = recordFetch(jsonAnswer({}));

        const result = await segmentLyricsWithAi(['la la', 'do re']);

        expect(segmentLyrics).toHaveBeenCalledTimes(1);
        expect(segmentLyrics).toHaveBeenCalledWith(['la la', 'do re']);
        expect(requests).toEqual([]);
        expect(result).toEqual({ boundaries: [['la ', 'la'], ['do ', 're']], appliedCount: 2, failures: [] });
    });

    it('on the web sends lyric segmentation directly to DeepSeek and preserves the abort signal', async () => {
        stubWebWindow('gemini', {}, true);
        // A null row is a line the model could not segment; it keeps the default split.
        const requests = recordFetch(jsonAnswer({
            model: 'deepseek-flash',
            choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ lines: [['la ', 'la'], null] }) } }],
        }));
        const { signal } = new AbortController();

        const result = await segmentLyricsWithAi(['la la', 'do re'], { signal });

        expect(requests).toHaveLength(1);
        expect(requests[0].url).toBe('https://api.deepseek.com/v1/chat/completions');
        expect(requests[0].init).toMatchObject({
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: 'Bearer test-deepseek-key' },
            signal: expect.any(AbortSignal),
        });
        const body = JSON.parse(String(requests[0].init.body));
        expect(body).toMatchObject({
            model: 'deepseek-flash',
            thinking: { type: 'disabled' },
            response_format: { type: 'json_object' },
        });
        expect(result).toEqual({ boundaries: [['la ', 'la'], null], appliedCount: 1, failures: [] });
    });

    it('on the web requires a browser-stored DeepSeek key before segmentation', async () => {
        vi.stubGlobal('window', {});
        const requests = recordFetch(jsonAnswer({}));

        await expect(segmentLyricsWithAi(['la la'])).rejects.toThrow('AI API Key is not configured');
        expect(requests).toEqual([]);
    });

    it('refuses an answer that does not cover every line, from the bridge or from the route', async () => {
        vi.stubGlobal('window', { electron: { segmentLyrics: vi.fn().mockResolvedValue([['la ', 'la']]) } });
        await expect(segmentLyricsWithAi(['la la', 'do re'])).rejects.toThrow('Segmentation response did not cover every line');

        stubWebWindow('gemini', {}, true);
        recordFetch(jsonAnswer({ choices: [{ finish_reason: 'stop', message: { content: JSON.stringify({ lines: [['la ', 'la']] }) } }] }));
        await expect(segmentLyricsWithAi(['la la', 'do re'])).rejects.toThrow('Segmentation response had 1 lines, expected 2');
    });
});

// A missing key makes the theme fall back to the cover's colours instead of showing a failure
// (useThemeController). That rests on the words of an error thrown in another process.
describe('the missing-key check', () => {
    const storeWith = (settings: Record<string, unknown>) => ({ get: (key: string) => settings[key] });
    const neverFetch = async () => {
        throw new Error('no request expected');
    };
    const thrownBy = async (run: () => Promise<unknown>) => run().then(
        () => { throw new Error('expected a failure'); },
        (error: unknown) => error,
    );

    it('knows the errors the main process throws when the key of the chosen service is not set', async () => {
        const gemini = await thrownBy(() => mainProcessClient.runAiJsonCompletion({
            store: storeWith({}), task: 'theme', systemPrompt: 's', sourcePrompt: 'u', customFetch: neverFetch,
        }));
        const openai = await thrownBy(() => mainProcessClient.runAiJsonCompletion({
            store: storeWith({ AI_PROVIDER: 'openai' }), task: 'theme', systemPrompt: 's', sourcePrompt: 'u', customFetch: neverFetch,
        }));

        expect((gemini as Error).message).toBe('GEMINI_API_KEY is not configured in settings');
        expect((openai as Error).message).toBe('OPENAI_API_KEY is not configured in settings');
        expect(isMissingAiApiKeyError(gemini)).toBe(true);
        expect(isMissingAiApiKeyError(openai)).toBe(true);
    });

    it('knows them as they arrive over the bridge', () => {
        expect(isMissingAiApiKeyError(new Error(
            'Error invoking remote method \'generate-theme\': Error: GEMINI_API_KEY is not configured in settings',
        ))).toBe(true);
        expect(isMissingAiApiKeyError(new Error(
            'Error invoking remote method \'generate-theme\': Error: OPENAI_API_KEY is not configured in settings',
        ))).toBe(true);
    });

    it('knows what our web theme routes answer when the deployment has no key', () => {
        // That each route answers this, and for nothing else: aiServerlessRequests.test.ts.
        expect(isMissingAiApiKeyError(new Error('Server configuration error'))).toBe(true);
    });

    it('does not take other failures for a missing key', () => {
        expect(isMissingAiApiKeyError(new Error('Failed to generate theme'))).toBe(false);
        expect(isMissingAiApiKeyError(new Error('Gemini API error: 400 Bad Request - API key not valid'))).toBe(false);
        expect(isMissingAiApiKeyError(new Error('fetch failed'))).toBe(false);
        expect(isMissingAiApiKeyError(undefined)).toBe(false);
    });
});
