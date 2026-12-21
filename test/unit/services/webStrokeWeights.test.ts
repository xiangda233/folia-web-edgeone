import { afterEach, describe, expect, it, vi } from 'vitest';
import { getWebStrokeWeights } from '@/services/analysis/webStrokeWeights';

// The two tiny fixtures use the SHA-256 of "abc". No network access or GPU is required.
vi.mock('../../../shared/modelManifest.json', () => ({
    default: {
        models: ['strokes_full6', 'strokes_own2'].map(name => ({
            name, bytes: 3,
            sha256: 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
            urls: ['https://example.org/{file}', 'https://origin.test/' + name, 'https://mirror.test/' + name],
        })),
    },
}));

afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
});

describe('web stroke models', () => {
    it('skips bad mirrors, omits credentials and gives the worker transferable buffers', async () => {
        const fetchModel = vi.fn(async (url: string) => new Response(url.startsWith('https://mirror.test') ? 'bad' : 'abc'));
        vi.stubGlobal('fetch', fetchModel);
        const result = await getWebStrokeWeights();
        expect(fetchModel).toHaveBeenCalledTimes(4);
        expect(fetchModel).toHaveBeenCalledWith('https://origin.test/strokes_full6',
            expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer' }));
        expect(result?.full6).toEqual(new Uint8Array([97, 98, 99]));
        expect(result?.own2).toEqual(result?.full6);
        expect(result?.own2.buffer).not.toBe(result?.full6.buffer);
    });

    it('requires both verified files and backs off after a failed load', async () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        const fetchModel = vi.fn(async (url: string) => new Response(url.endsWith('own2') ? 'ab' : 'abc'));
        vi.stubGlobal('fetch', fetchModel);
        expect(await getWebStrokeWeights()).toBeNull();
        expect(await getWebStrokeWeights()).toBeNull();
        expect(fetchModel).toHaveBeenCalledTimes(3);
        vi.advanceTimersByTime(5 * 60_000);
        fetchModel.mockImplementation(async () => new Response('abc'));
        expect(await getWebStrokeWeights()).not.toBeNull();
    });
});
