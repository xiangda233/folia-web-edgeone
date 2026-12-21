import { afterEach, describe, expect, it, vi } from 'vitest';
import { kugouMediaTarget, serveKugouMedia } from '../../../sources/kugou/core/kugouMediaRelay.mjs';
import { kugouPlaybackUrl } from '../../../sources/kugou/core/kugouProvider';
import { createWebAudioRelay } from '../../../sources/kugou/core/kugouWebMedia';
import { onRequest as lyricProxy } from '../../../cloud-functions/api/lyric-proxy.js';
import { onRequest as mediaRoute } from '../../../edge-functions/api/kugou-media.js';

// Observed CDN URL shape and headers: HTTP 200, octet-stream, 27.8 MB, byte ranges; HTTPS has a host-name mismatch.
const base = 'https://music.example';
const upstreamUrl = `http://fs.youthandroid2.kugou.com/202612061524/${'a'.repeat(32)}/v3/track/full/song.flac`;
const request = (target = upstreamUrl, method = 'GET', headers: Record<string, string> = {}) => new Request(
    `${base}/api/kugou-media?url=${encodeURIComponent(target)}`, { method,
        headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', Cookie: 'private-browser-cookie', Authorization: 'private-browser-header', ...headers } },
);
const audioResponse = (status = 200, extra = {}) => new Response('abcd', { status,
    headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': '4', 'Accept-Ranges': 'bytes, bytes', ...extra } });
afterEach(() => vi.unstubAllGlobals());

describe('EdgeOne anonymous lyric fallback', () => {
    const target = 'https://krcs.kugou.com/search?ver=1&man=no&client=mobi&hash=ABC&duration=269000&album_audio_id=32100650';
    const fallback = (url: string) => new Request(base + '/api/lyric-proxy?use=fallback&url=' + encodeURIComponent(url), {
        headers: { Cookie: 'private-browser-cookie', Authorization: 'private-browser-header' },
    });

    it('relays allowed anonymous searches without forwarding credentials or upstream cookies', async () => {
        const send = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(async () => new Response('{"ok":true}', {
            headers: { 'Set-Cookie': 'private-upstream-cookie' },
        }));
        vi.stubGlobal('fetch', send);
        const response = await lyricProxy({ request: fallback(target) });
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ ok: true });
        expect(response.headers.get('set-cookie')).toBeNull();
        const sent = new Headers(send.mock.calls[0][1].headers);
        expect(sent.has('authorization')).toBe(false);
        expect(sent.has('cookie')).toBe(false);
    });

    it('refuses other hosts, unlisted parameters and disabled platforms before any fetch', async () => {
        const send = vi.fn();
        vi.stubGlobal('fetch', send);
        for (const bad of [target.replace('krcs.kugou.com', 'example.org'), target + '&token=bad']) {
            const response = await lyricProxy({ request: fallback(bad) });
            expect(response.status).toBe(403);
            expect(response.headers.get('X-Folia-Relay')).toBe('refused');
        }
        const env = { FOLIA_LYRIC_FALLBACK_PLATFORMS: 'qq' };
        expect((await lyricProxy({ request: fallback(target), env })).status).toBe(403);
        expect(send).not.toHaveBeenCalled();
    });
});

describe('KuGou web media relay', () => {
    it('enables only explicitly configured same-origin deployment relays', () => {
        const error = (message: string) => new Error(message);
        expect(createWebAudioRelay({}, {}, base, error)).toBeUndefined();
        expect(createWebAudioRelay({ VITE_KUGOU_AUDIO_RELAY: '/api/kugou-media' }, {}, '', error)).toBeUndefined();
        const relay = createWebAudioRelay({ VITE_KUGOU_AUDIO_RELAY: '/api/kugou-media' }, {}, base, error);
        expect(new URL(relay!(upstreamUrl)).searchParams.get('url')).toBe(upstreamUrl);
        expect(() => createWebAudioRelay({ VITE_KUGOU_AUDIO_RELAY: 'https://other.example/relay' }, {}, base, error)!(upstreamUrl))
            .toThrow('same-origin');
    });
    it('uses the configured relay for the broken TLS host and retains desktop and unconfigured behavior', () => {
        const relay = vi.fn((url: string) => `${base}/api/kugou-media?url=${encodeURIComponent(url)}`);
        expect(kugouPlaybackUrl(upstreamUrl, 'web', relay)).toBe(relay(upstreamUrl));
        expect(kugouPlaybackUrl(upstreamUrl.replace('http:', 'https:'), 'web', relay)).toContain('/api/kugou-media?url=');
        relay.mockClear();
        expect(kugouPlaybackUrl(upstreamUrl, 'electron', relay)).toBe(upstreamUrl);
        expect(kugouPlaybackUrl('http://fs.android.kugou.com/song.mp3', 'web', relay)).toBe('https://fs.android.kugou.com/song.mp3');
        expect(relay).not.toHaveBeenCalled();
        expect(kugouPlaybackUrl(upstreamUrl, 'web')).toBe(upstreamUrl.replace('http:', 'https:'));
    });

    it('streams the complete body and forwards only media response headers, without browser credentials', async () => {
        const fetchImpl = vi.fn<typeof fetch>(async () => audioResponse(200, { 'Set-Cookie': 'upstream-private', Location: 'https://other.example' }));
        const response = await serveKugouMedia(request(), fetchImpl);
        expect(response.status).toBe(200);
        expect(await response.text()).toBe('abcd');
        expect(response.headers.get('accept-ranges')).toBe('bytes');
        expect(response.headers.has('set-cookie')).toBe(false);
        expect(response.headers.has('location')).toBe(false);
        const [url, options] = fetchImpl.mock.calls[0];
        expect(url).toBe(upstreamUrl);
        expect(options).toMatchObject({ credentials: 'omit', redirect: 'error' });
        const forwarded = new Headers(options?.headers);
        expect(forwarded.has('cookie')).toBe(false);
        expect(forwarded.has('authorization')).toBe(false);
    });

    it('preserves byte ranges and serves HEAD for a complete FLAC larger than the cloud buffered limit', async () => {
        const fetchImpl = vi.fn<typeof fetch>(async () => audioResponse(206, { 'Content-Range': 'bytes 100-103/27818359' }));
        const part = await serveKugouMedia(request(upstreamUrl, 'GET', { Range: 'bytes=100-103', 'If-Range': '"etag"' }), fetchImpl);
        expect(part.status).toBe(206);
        expect(part.headers.get('content-range')).toBe('bytes 100-103/27818359');
        expect(new Headers(fetchImpl.mock.calls[0][1]?.headers).get('range')).toBe('bytes=100-103');
        expect(await part.text()).toBe('abcd');
        const headFetch = vi.fn(async () => new Response(null, { headers: {
            'Content-Type': 'application/octet-stream', 'Content-Length': '27818359', 'Accept-Ranges': 'bytes',
        } }));
        const head = await serveKugouMedia(request(upstreamUrl, 'HEAD'), headFetch);
        expect(head.status).toBe(200);
        expect(head.headers.get('content-length')).toBe('27818359');
        expect(await head.text()).toBe('');
    });

    it('rejects arbitrary hosts, paths, credentials, parameters and cross-site requests without fetching', async () => {
        const fetchImpl = vi.fn();
        for (const target of [upstreamUrl.replace('fs.youthandroid2.kugou.com', '127.0.0.1'),
            upstreamUrl.replace('kugou.com', 'kugou.com.evil.test'), upstreamUrl.replace('http:', 'ftp:'),
            upstreamUrl.replace('http://', 'http://user:password@'), upstreamUrl + '?token=private',
            upstreamUrl + '#fragment', 'http://fs.youthandroid2.kugou.com/admin/song.mp3']) {
            expect(kugouMediaTarget(target)).toBeNull();
            expect((await serveKugouMedia(request(target), fetchImpl)).status).toBe(403);
        }
        expect((await serveKugouMedia(request(upstreamUrl, 'GET', { 'Sec-Fetch-Site': 'cross-site' }), fetchImpl)).status).toBe(403);
        expect((await serveKugouMedia(request(upstreamUrl, 'POST'), fetchImpl)).status).toBe(405);
        for (const range of ['bytes=1-0', 'bytes=-0', 'bytes=0-1,3-4', 'garbage']) {
            expect((await serveKugouMedia(request(upstreamUrl, 'GET', { Range: range }), fetchImpl)).status).toBe(416);
        }
        expect(fetchImpl).not.toHaveBeenCalled();
    });

    it('does not relay redirect bodies, HTML, excessive sizes or malformed partial responses', async () => {
        for (const response of [new Response('html', { status: 302, headers: { Location: base } }),
            new Response('html', { headers: { 'Content-Type': 'text/html', 'Content-Length': '4' } }),
            new Response('large', { headers: { 'Content-Type': 'audio/flac', 'Content-Length': String(257 * 1024 * 1024) } }),
            audioResponse(206)]) {
            expect((await serveKugouMedia(request(), async () => response)).status).toBe(502);
        }
        const rangeError = await serveKugouMedia(request(), async () => new Response(null, {
            status: 416, headers: { 'Content-Range': 'bytes */100' },
        }));
        expect(rangeError.status).toBe(416);
        expect(rangeError.headers.get('content-range')).toBe('bytes */100');
        vi.stubGlobal('fetch', vi.fn(async () => audioResponse()));
        expect((await mediaRoute({ request: request() })).status).toBe(200);
    });

    it('allows only the fixed public legacy play-info request and normalizes its observed text/html JSON', async () => {
        const fetchImpl = vi.fn<typeof fetch>(async () => new Response(JSON.stringify({ err_code: 0, url: '' }), {
            headers: { 'Content-Type': 'text/html; charset=utf-8', 'Set-Cookie': 'private' },
        }));
        vi.stubGlobal('fetch', fetchImpl);
        const target = `https://m.kugou.com/app/i/getSongInfo.php?cmd=playInfo&hash=${'a'.repeat(32)}`;
        const make = (url: string) => new Request(`${base}/api/lyric-proxy?url=${encodeURIComponent(url)}`);
        const response = await lyricProxy({ request: make(target) });
        expect(response.status).toBe(200);
        expect(response.headers.get('content-type')).toContain('application/json');
        expect(response.headers.has('set-cookie')).toBe(false);
        expect(await response.json()).toEqual({ err_code: 0, url: '' });
        expect(fetchImpl.mock.calls[0][1]).toMatchObject({ credentials: 'omit', redirect: 'error' });
        fetchImpl.mockClear();
        for (const url of [target + '&cookie=private', target + '&hash=extra', target.replace('playInfo', 'other'), target.replace('/app/i/', '/other/')]) {
            expect((await lyricProxy({ request: make(url) })).status).toBe(403);
        }
        expect(fetchImpl).not.toHaveBeenCalled();
    });
});
