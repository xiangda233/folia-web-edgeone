import { createServer, type Server, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { fetchBodianMedia } from '../../../sources/bodian/core/bodianWebMediaFetch.mjs';

// Exercise the real Node transport against local byte fixtures, without any provider credentials.
async function withServer(handler: (request: IncomingMessage, response: ServerResponse) => void,
    run: (url: string, server: Server) => Promise<void>) {
    const server = createServer(handler);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('No fixture port');
        await run('http://127.0.0.1:' + address.port, server);
    } finally {
        server.closeAllConnections();
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
}

describe('Bodian native web media transport', () => {
    it('uses native requests and preserves range metadata and binary bytes', async () => {
        const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('fixture global fetch unavailable'));
        try {
            await withServer((request, response) => {
                expect(request.method).toBe('GET');
                expect(request.headers.range).toBe('bytes=0-3');
                expect(request.headers['accept-encoding']).toBe('identity');
                expect(request.headers.cookie).toBeUndefined();
                response.writeHead(206, { 'Content-Type': 'audio/mpeg', 'Content-Length': '4', 'Content-Range': 'bytes 0-3/4' });
                response.end(Buffer.from([0, 1, 128, 255]));
            }, async url => {
                const response = await fetchBodianMedia(new URL(url), { headers: { Range: 'bytes=0-3', 'Accept-Encoding': 'identity' } });
                expect(response.status).toBe(206);
                expect(response.headers.get('content-range')).toBe('bytes 0-3/4');
                expect([...new Uint8Array(await response.arrayBuffer())]).toEqual([0, 1, 128, 255]);
                expect(fetch).not.toHaveBeenCalled();
            });
        } finally { fetch.mockRestore(); }
    });

    it('does not follow redirects and handles a bodyless upstream response', async () => {
        const paths: string[] = [];
        await withServer((request, response) => {
            paths.push(request.url ?? '');
            response.writeHead(request.url === '/empty' ? 204 : 302, { Location: '/other' });
            response.end();
        }, async url => {
            const redirect = await fetchBodianMedia(url);
            expect(redirect.status).toBe(302);
            await redirect.body?.cancel();
            expect((await fetchBodianMedia(url + '/empty')).status).toBe(204);
            expect(paths).toEqual(['/', '/empty']);
        });
        await expect(fetchBodianMedia('file:///fixture')).rejects.toThrow('Invalid media protocol');
    });

    it('aborts an unfinished request using the caller signal', async () => {
        const controller = new AbortController();
        await withServer(() => controller.abort(), async url => {
            await expect(fetchBodianMedia(url, { signal: controller.signal })).rejects.toMatchObject({ code: 'ABORT_ERR' });
        });
    });

    it('closes the native response when the bounded reader cancels its body', async () => {
        let closeResponse: () => void = () => {};
        const closed = new Promise<void>(resolve => { closeResponse = resolve; });
        await withServer((_request, response) => {
            response.on('close', closeResponse);
            response.writeHead(200, { 'Content-Type': 'image/jpeg' });
            response.write('ab');
        }, async url => {
            const response = await fetchBodianMedia(url);
            const reader = response.body!.getReader();
            expect((await reader.read()).value?.byteLength).toBe(2);
            await reader.cancel();
            await closed;
        });
    });
});
