import { describe, expect, it, vi } from 'vitest';
import { serveBodianMedia } from '../../../sources/bodian/core/bodianMediaRelay.mjs';
import { bodianAudioRoute } from '../../../cloud-functions/_shared/bodianAudio.mjs';
import { sealBodian } from '../../../cloud-functions/_shared/bodianSession.mjs';
import { onRequest } from '../../../edge-functions/api/bodian-media.js';

// Cross-runtime capability authentication and real streaming, using synthetic bytes only.
const base = 'https://example.test';
const secret = 'a'.repeat(64);
const env = { BODIAN_WEB_PREVIEW: 'true', BODIAN_SESSION_SECRET: secret };
const route = () => bodianAudioRoute('https://bd-lv.kuwo.cn/fixture.flac?sign=fixture', secret)!;
const request = (path = route(), headers: Record<string, string> = {}, method = 'GET') => new Request(base + path, {
    method, headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', ...headers },
});
const upstream = (body = 'abcd', status = 200, headers = {}) => new Response(body, {
    status, headers: { 'Content-Type': 'audio/flac', 'Content-Length': String(body.length), ...headers },
});

describe('Bodian streamed edge media', () => {
    it('authenticates Node-minted capsules and returns initial bytes before a >1MB body finishes', async () => {
        let finish!: () => void;
        const wait = new Promise<void>(resolve => { finish = resolve; });
        const remaining = new Uint8Array(1024 * 1024 + 1);
        const stream = new ReadableStream({ async start(controller) {
            controller.enqueue(new Uint8Array([1, 2, 3, 4]));
            await wait;
            controller.enqueue(remaining);
            controller.close();
        } });
        const fetcher = vi.fn<typeof fetch>(async () => new Response(stream, { headers: {
            'Content-Type': 'audio/flac', 'Content-Length': String(remaining.length + 4), 'Set-Cookie': 'private=fixture',
        } }));
        const response = await serveBodianMedia(request(), env, fetcher);
        expect(response.status).toBe(200);
        expect(response.headers.has('set-cookie')).toBe(false);
        const init = fetcher.mock.calls[0][1] ?? {};
        expect(init).toMatchObject({ method: 'GET', credentials: 'omit', redirect: 'error' });
        expect(new Headers(init.headers).has('Cookie')).toBe(false);
        expect(new Headers(init.headers).has('Range')).toBe(false);
        const reader = response.body!.getReader();
        expect([...(await reader.read()).value!]).toEqual([1, 2, 3, 4]);
        finish();
        let received = 4;
        while (true) { const part = await reader.read(); if (part.done) break; received += part.value.length; }
        expect(received).toBe(1024 * 1024 + 5);
    });

    it('preserves partial ranges, chunked 206 metadata, suffix ranges and HEAD for large tracks', async () => {
        const fetcher = vi.fn<typeof fetch>(async () => new Response('bcd', { status: 206, headers: {
            'Content-Type': 'audio/flac', 'Content-Range': 'bytes 1-3/4',
        } }));
        const result = await serveBodianMedia(request(route(), { Range: 'bytes=1-', 'If-Range': 'fixture-etag' }), env, fetcher);
        expect(result.headers.get('content-length')).toBe('3');
        expect(result.headers.get('content-range')).toBe('bytes 1-3/4');
        expect(await result.text()).toBe('bcd');
        expect(new Headers(fetcher.mock.calls[0][1]?.headers).get('If-Range')).toBe('fixture-etag');
        expect((await serveBodianMedia(request(route(), { Range: 'bytes=-3' }), env, fetcher)).status).toBe(206);
        const capped = await serveBodianMedia(request(route(), { Range: 'bytes=0-' }), env,
            async () => upstream('abcd', 206, { 'Content-Range': 'bytes 0-3/100' }));
        expect(capped.status).toBe(206);
        expect(await capped.text()).toBe('abcd');
        const head = await serveBodianMedia(request(route(), {}, 'HEAD'), env, async () => new Response(null, {
            headers: { 'Content-Type': 'audio/flac', 'Content-Length': '8000000' },
        }));
        expect(head.status).toBe(200);
        expect(head.headers.get('content-length')).toBe('8000000');
        expect(await head.text()).toBe('');
    });

    it('rejects invalid, expired, wrong-kind and untrusted-host capabilities before fetching', async () => {
        const fetcher = vi.fn(async () => upstream());
        const mint = (url: string, exp: number, kind = 'media') => '/api/bodian-media?k=' + sealBodian({
            url, deviceId: '0'.repeat(32), exp,
        }, secret, kind);
        for (const path of [route() + 'x', mint('https://bd-lv.kuwo.cn/a', 1),
            mint('https://bd-lv.kuwo.cn/a', Date.now() + 10000, 'account'),
            mint('https://bd-lv.kuwo.cn.evil.test/a', Date.now() + 10000),
            mint('https://user:private@bd-lv.kuwo.cn/a', Date.now() + 10000)]) {
            expect((await serveBodianMedia(request(path), env, fetcher)).status).toBe(404);
        }
        expect((await serveBodianMedia(request(), { ...env, BODIAN_SESSION_SECRET: 'b'.repeat(64) }, fetcher)).status).toBe(404);
        expect((await onRequest({ request: request(), env: {} })).status).toBe(404);
        expect((await serveBodianMedia(request(route(), { 'Sec-Fetch-Site': 'cross-site' }), env, fetcher)).status).toBe(403);
        expect((await serveBodianMedia(request(route(), {}, 'POST'), env, fetcher)).status).toBe(405);
        expect((await serveBodianMedia(request(route() + '&other=1'), env, fetcher)).status).toBe(400);
        for (const range of ['bytes=3-1', 'bytes=0-1,3-4', 'bytes=-0', 'bad']) {
            expect((await serveBodianMedia(request(route(), { Range: range }), env, fetcher)).status).toBe(416);
        }
        expect(fetcher).not.toHaveBeenCalled();
    });

    it('rejects redirects, HTML, invalid ranges and oversized metadata without relaying them', async () => {
        for (const reply of [() => new Response(null, { status: 302, headers: { Location: 'https://other.test' } }),
            () => upstream('<html>', 200, { 'Content-Type': 'text/html' }),
            () => upstream('abcd', 200, { 'Content-Length': '999999999' }),
            () => upstream('abcd', 200, { 'Content-Length': '-4' }),
            () => upstream('abcd', 206, { 'Content-Range': 'bytes 0-3/4' })]) {
            expect((await serveBodianMedia(request(), env, async () => reply())).status).toBe(502);
        }
        expect((await serveBodianMedia(request(route(), { Range: 'bytes=1-3' }), env,
            async () => upstream('abcd', 206, { 'Content-Range': 'bytes 0-3/4' }))).status).toBe(502);
        const unavailable = await serveBodianMedia(request(), env, async () => { throw new Error('private-address'); });
        expect(unavailable.status).toBe(502);
        expect(await unavailable.text()).toBe('');
    });

    it('detects truncated and oversized streams and forwards cancellation', async () => {
        for (const body of ['abc', 'abcde']) {
            const response = await serveBodianMedia(request(), env, async () => upstream(body, 200, { 'Content-Length': '4' }));
            await expect(response.text()).rejects.toThrow(/Incomplete|Oversized/);
        }
        const cancel = vi.fn();
        const response = await serveBodianMedia(request(), env, async () => new Response(new ReadableStream({ cancel }), {
            headers: { 'Content-Type': 'audio/flac', 'Content-Length': '4' },
        }));
        await response.body!.cancel();
        expect(cancel).toHaveBeenCalledOnce();
        const invalidRange = await serveBodianMedia(request(route(), { Range: 'bytes=99-' }), env,
            async () => new Response(null, { status: 416, headers: { 'Content-Range': 'bytes */4' } }));
        expect(invalidRange.status).toBe(416);
        expect(invalidRange.headers.get('content-range')).toBe('bytes */4');
    });

    it('propagates request cancellation while waiting for headers and while reading the body', async () => {
        const incoming = new AbortController();
        let finish!: (response: Response) => void;
        const fetcher = vi.fn<typeof fetch>(() => new Promise(resolve => { finish = resolve; }));
        const pending = serveBodianMedia(new Request(request(), { signal: incoming.signal }), env, fetcher);
        await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
        const signal = fetcher.mock.calls[0][1]?.signal;
        incoming.abort();
        expect(signal?.aborted).toBe(true);
        const cancel = vi.fn();
        finish(new Response(new ReadableStream({ cancel }), { headers: { 'Content-Type': 'audio/flac', 'Content-Length': '4' } }));
        expect((await pending).status).toBe(408);
        expect(cancel).toHaveBeenCalledOnce();

        const duringBody = new AbortController();
        const bodyCancelled = vi.fn();
        const response = await serveBodianMedia(new Request(request(), { signal: duringBody.signal }), env,
            async () => new Response(new ReadableStream({ cancel: bodyCancelled }), {
                headers: { 'Content-Type': 'audio/flac', 'Content-Length': '4' },
            }));
        const read = response.text();
        duringBody.abort();
        await expect(read).rejects.toThrow('cancelled');
        expect(bodyCancelled).toHaveBeenCalledOnce();
    });
});
