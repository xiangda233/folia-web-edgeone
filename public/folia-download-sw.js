// Imported by the PWA worker: this public entry must be an unbundled script like the cover route.
// Each browser request pulls one chunk from its originating tab; audio is never put in CacheStorage.
(() => {
    const protocol = 'folia-audio-download-v1';
    const prefix = '/__folia_download/';
    const downloads = new Map();
    self.addEventListener('message', event => {
        if (event.data?.type !== protocol || !event.ports[0]) return;
        const port = event.ports[0];
        if (!event.source?.url || new URL(event.source.url).origin !== self.location.origin) { port.close(); return; }
        if (event.data.action === 'probe') {
            event.waitUntil(self.clients.claim().then(() => { port.postMessage('ready'); port.close(); }));
            return;
        }
        const { id, fileName, mimeType } = event.data;
        if (event.data.action !== 'download' || typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id)
            || typeof fileName !== 'string' || !['audio/mpeg', 'audio/flac'].includes(mimeType) || downloads.has(id)) { port.close(); return; }
        let controller;
        let pendingPull;
        let settled = false;
        let timer;
        const finish = (type, error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            downloads.delete(id);
            if (error) controller?.error(error);
            pendingPull?.();
            port.postMessage({ type });
            port.close();
        };
        const resetTimer = () => {
            clearTimeout(timer);
            timer = setTimeout(() => finish('error', new Error('Audio download timed out')), 120000);
        };
        const stream = new ReadableStream({
            start(value) { controller = value; },
            pull() {
                resetTimer();
                return new Promise(resolve => { pendingPull = resolve; port.postMessage({ type: 'pull' }); });
            },
            cancel() { finish('cancel'); },
        }, { highWaterMark: 0 });
        port.onmessage = message => {
            if (settled) return;
            const data = message.data;
            if (data.type === 'error') { finish('error', new Error('Audio source interrupted')); return; }
            if (!pendingPull) { finish('error', new Error('Unexpected audio chunk')); return; }
            if (data.type === 'end') { controller.close(); finish('complete'); }
            else if (data.type === 'chunk' && data.bytes instanceof ArrayBuffer) {
                resetTimer();
                controller.enqueue(new Uint8Array(data.bytes));
                const resolve = pendingPull;
                pendingPull = undefined;
                resolve();
            } else finish('error', new Error('Invalid audio chunk'));
        };
        port.onmessageerror = () => finish('error', new Error('Invalid audio message'));
        downloads.set(id, { stream, fileName, mimeType });
        resetTimer();
        port.postMessage({ type: 'ready' });
    });
    self.addEventListener('fetch', event => {
        const url = new URL(event.request.url);
        if (url.origin !== self.location.origin || !url.pathname.startsWith(prefix)) return;
        const entry = downloads.get(url.pathname.slice(prefix.length));
        if (!entry || event.request.method !== 'GET') {
            event.respondWith(new Response('Download expired', { status: 404 }));
            return;
        }
        downloads.delete(url.pathname.slice(prefix.length));
        // RFC 5987 filename preserves Unicode and cannot inject another HTTP header.
        const encoded = encodeURIComponent(entry.fileName).replace(/['()*]/g, char => `%${char.charCodeAt(0).toString(16)}`);
        event.respondWith(new Response(entry.stream, { headers: {
            'Content-Type': entry.mimeType,
            'Content-Disposition': `attachment; filename*=UTF-8''${encoded}`,
            'Cache-Control': 'no-store',
            'X-Content-Type-Options': 'nosniff',
        } }));
    });
})();
