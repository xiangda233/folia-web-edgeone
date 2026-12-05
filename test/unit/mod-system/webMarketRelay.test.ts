import { describe, expect, it, vi } from 'vitest';
import { createModMarketRelay } from '../../../cloud-functions/_shared/modMarket.mjs';
import { browserMarketResourceUrl, getBrowserMarketReadme } from '../../../src/mods/web/browserMarketCatalog';
import { downloadBrowserPackage } from '../../../src/mods/web/browserModPackage';
import { normalizeBrowserCatalog } from '../../../src/mods/web/browserMarketCatalog';
import entryFixture from '../../fixtures/folium-web/aurora-entry.json';

// Real market ZIPs and README files omit CORS headers; browser requests must use the same-origin relay.
const origin = 'https://folium-compound.cielaniska.top';
const request = (path: string, method = 'GET') => new Request(`https://player.example/api/mod-market?path=${encodeURIComponent(path)}`, { method });

describe('official market same-origin relay', () => {
    it.each([undefined, new EventTarget()])('accepts platform request wrappers without a native AbortSignal (%s)', async signal => {
        const fetcher = vi.fn<typeof fetch>(async () => new Response('zip', { headers: { 'Content-Type': 'application/zip' } }));
        const response = await createModMarketRelay({ fetchImpl: fetcher })({
            method: 'GET', url: request('/downloads/a.zip').url, signal,
        });
        expect(response.status).toBe(200);
        expect(await response.text()).toBe('zip');
        expect(fetcher.mock.calls[0][1]?.signal).toBeInstanceOf(AbortSignal);
    });

    it('relays ZIP bytes without requiring upstream CORS or forwarding caller credentials', async () => {
        const fetcher = vi.fn<typeof fetch>(async () => new Response(new Uint8Array([1, 2, 3]), {
            headers: { 'Content-Type': 'application/zip', 'Set-Cookie': 'upstream=private' },
        }));
        const relay = createModMarketRelay({ fetchImpl: fetcher });
        const input = request('/downloads/sample-aurora-visualizer-1.0.1.zip');
        input.headers.set('Cookie', 'player=private');
        input.headers.set('Authorization', 'Bearer private');
        const response = await relay(input);
        expect(response.status).toBe(200);
        expect(Array.from(new Uint8Array(await response.arrayBuffer()))).toEqual([1, 2, 3]);
        expect(response.headers.get('set-cookie')).toBeNull();
        expect(fetcher).toHaveBeenCalledWith(`${origin}/downloads/sample-aurora-visualizer-1.0.1.zip`, expect.objectContaining({
            credentials: 'omit', redirect: 'error', headers: { Accept: 'application/zip' },
        }));
    });

    it.each(['//other.example/a.zip', 'https://other.example/a.zip', '/downloads/../private.zip', '/downloads/%2e%2e/a.zip', '/downloads/a.zip?token=x', '/readmes/a.html', '/catalog.json'])(
        'rejects a resource outside the fixed public allowlist: %s', async path => {
            const fetcher = vi.fn<typeof fetch>();
            expect((await createModMarketRelay({ fetchImpl: fetcher })(request(path))).status).toBe(400);
            expect(fetcher).not.toHaveBeenCalled();
        },
    );

    it('rejects extra parameters, non-GET requests, redirects and oversized responses', async () => {
        const fetcher = vi.fn<typeof fetch>(async () => new Response('bad', { headers: { 'Content-Type': 'application/zip', 'Content-Length': '200000000' } }));
        const relay = createModMarketRelay({ fetchImpl: fetcher });
        expect((await relay(new Request('https://player.example/api/mod-market?path=/downloads/a.zip&url=https://other.example'))).status).toBe(400);
        expect((await relay(request('/downloads/a.zip', 'POST'))).status).toBe(405);
        expect((await relay(request('/downloads/a.zip'))).status).toBe(502);
        fetcher.mockRejectedValueOnce(new TypeError('redirect'));
        expect((await relay(request('/downloads/a.zip'))).status).toBe(502);
    });

    it('caps bodies even without Content-Length and refuses unexpected upstream content types', async () => {
        const fetcher = vi.fn<typeof fetch>(async () => new Response('a'.repeat(262145), { headers: { 'Content-Type': 'text/markdown' } }));
        const relay = createModMarketRelay({ fetchImpl: fetcher });
        const oversized = await relay(request('/readmes/mod-1.0.0.md'));
        await expect(oversized.text()).rejects.toThrow('market-too-large');
        fetcher.mockResolvedValueOnce(new Response('<html>error</html>', { headers: { 'Content-Type': 'text/html' } }));
        expect((await relay(request('/downloads/mod-1.0.0.zip'))).status).toBe(502);
    });

    it('propagates caller cancellation while the upstream has not returned response headers', async () => {
        const controller = new AbortController();
        const fetcher = vi.fn<typeof fetch>(async (_url, options) => await new Promise<Response>((_resolve, reject) => {
            options?.signal?.addEventListener('abort', () => reject(new Error('cancelled')), { once: true });
        }));
        const pending = createModMarketRelay({ fetchImpl: fetcher })(new Request(request('/downloads/a.zip'), { signal: controller.signal }));
        controller.abort();
        expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
        expect((await pending).status).toBe(502);
    });

    it('cancels the upstream body when the downstream stops reading', async () => {
        let cancelled = false;
        const fetcher = vi.fn<typeof fetch>(async () => new Response(new ReadableStream<Uint8Array>({
            cancel() { cancelled = true; },
        }), { headers: { 'Content-Type': 'application/zip' } }));
        const response = await createModMarketRelay({ fetchImpl: fetcher })(request('/downloads/a.zip'));
        await response.body?.cancel();
        expect(cancelled).toBe(true);
    });

    it('bridges platform cancellation events and removes listeners after the body finishes', async () => {
        const platformSignal = new EventTarget();
        const remove = vi.spyOn(platformSignal, 'removeEventListener');
        const fetcher = vi.fn<typeof fetch>(async () => new Response('zip', { headers: { 'Content-Type': 'application/zip' } }));
        const relay = createModMarketRelay({ fetchImpl: fetcher });
        const input = { method: 'GET', url: request('/downloads/a.zip').url, signal: platformSignal };
        const response = await relay(input);
        platformSignal.dispatchEvent(new Event('abort'));
        expect(fetcher.mock.calls[0][1]?.signal?.aborted).toBe(true);
        await response.text();
        expect(remove).toHaveBeenCalledWith('abort', expect.any(Function));
    });

    it('keeps the deadline active through streaming and releases it on completion', async () => {
        vi.useFakeTimers();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const fetcher = vi.fn<typeof fetch>(async (_url, options) => new Response(new ReadableStream<Uint8Array>({
                start(controller) {
                    options?.signal?.addEventListener('abort', () => controller.error(new Error('aborted')));
                },
            }), { headers: { 'Content-Type': 'application/zip' } }));
            const response = await createModMarketRelay({ fetchImpl: fetcher })(request('/downloads/a.zip'));
            const failedRead = expect(response.arrayBuffer()).rejects.toThrow('aborted');
            await vi.advanceTimersByTimeAsync(25000);
            await failedRead;
            expect(vi.getTimerCount()).toBe(0);
            fetcher.mockResolvedValueOnce(new Response('zip', { headers: { 'Content-Type': 'application/zip' } }));
            await (await createModMarketRelay({ fetchImpl: fetcher })(request('/downloads/a.zip'))).text();
            expect(vi.getTimerCount()).toBe(0);
        } finally { vi.useRealTimers(); warn.mockRestore(); }
    });

    it('reports a deadline before headers and preserves safe HTTP details in browser download errors', async () => {
        vi.useFakeTimers();
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
        try {
            const fetcher = vi.fn<typeof fetch>(async (_url, options) => await new Promise<Response>((_resolve, reject) => {
                options?.signal?.addEventListener('abort', () => reject(new Error('deadline')));
            }));
            const pending = createModMarketRelay({ fetchImpl: fetcher })(request('/downloads/a.zip'));
            await vi.advanceTimersByTimeAsync(25000);
            const response = await pending;
            expect(response.status).toBe(504);
            expect(response.headers.get('x-folia-market-error')).toBe('market-timeout');
            expect(vi.getTimerCount()).toBe(0);
            const entry = normalizeBrowserCatalog({ format: 'folium-market-catalog', version: 3, mods: [entryFixture] }).mods[0];
            vi.stubGlobal('fetch', vi.fn(async () => response));
            await expect(downloadBrowserPackage(entry)).rejects.toThrow('market-download-failed: HTTP 504 (market-timeout)');
        } finally { vi.unstubAllGlobals(); vi.useRealTimers(); warn.mockRestore(); }
    });

    it('routes browser downloads and README reads through the relay', async () => {
        const entry = normalizeBrowserCatalog({ format: 'folium-market-catalog', version: 3, mods: [entryFixture] }).mods[0];
        const fetcher = vi.fn<typeof fetch>(async () => new Response(new Uint8Array([1])));
        vi.stubGlobal('fetch', fetcher);
        try {
            await downloadBrowserPackage(entry);
            expect(fetcher.mock.calls[0][0]).toBe('/api/mod-market?path=%2Fdownloads%2Fsample-aurora-visualizer-1.0.1.zip');
            fetcher.mockResolvedValueOnce(new Response('# README'));
            expect(await getBrowserMarketReadme(`${origin}/readmes/mod-1.0.0.md`)).toMatchObject({ ok: true, text: '# README' });
            expect(fetcher.mock.calls[1][0]).toBe('/api/mod-market?path=%2Freadmes%2Fmod-1.0.0.md');
            expect(browserMarketResourceUrl('https://other.example/downloads/a.zip', '/downloads/')).toBeNull();
        } finally { vi.unstubAllGlobals(); }
    });
});
