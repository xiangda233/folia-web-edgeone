// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { neteaseApi, NETEASE_ONLINE_REQUEST_LIMIT_MS } from '../../../sources/netease/core/netease';
import { createNeteaseCore } from '../helpers/neteaseSource';

// Bounds the first playlist-detail request, including a response body that never finishes.

beforeEach(async () => {
    vi.stubEnv('VITE_NETEASE_API_BASE', '/api/netease');
    localStorage.clear();
    await createNeteaseCore();
    vi.useFakeTimers();
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
});

describe('playlist detail timeout', () => {
    it.each(['connection', 'body'])('aborts when the %s never finishes', async stage => {
        let signal: AbortSignal | null = null;
        let finishBody: (() => void) | undefined;
        const fetch = vi.fn((_url: string, options: RequestInit) => {
            signal = options.signal ?? null;
            if (stage === 'connection') return new Promise<Response>(() => {});
            return Promise.resolve(new Response(new ReadableStream({ start(controller) { finishBody = () => controller.close(); } })));
        });
        vi.stubGlobal('fetch', fetch);
        const outcome = neteaseApi.getPlaylistDetail(1).catch((error: unknown) => error);
        await vi.advanceTimersByTimeAsync(NETEASE_ONLINE_REQUEST_LIMIT_MS);
        expect(fetch).toHaveBeenCalledTimes(1);
        expect(fetch.mock.calls[0][1].signal?.aborted).toBe(true);
        expect(signal).not.toBeNull();
        await expect(outcome).resolves.toMatchObject({ code: 'network', cause: { timedOut: true } });
        finishBody?.();
    });
});
