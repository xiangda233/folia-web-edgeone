// Publishes verified module trees under versioned same-origin URLs, preserving relative imports and assets.
const CACHE_NAME = 'folia-web-mod-files-v1';
const PREFIX = '/__folia_mods/';
const MIME: Record<string, string> = { mjs: 'text/javascript', js: 'text/javascript', json: 'application/json', css: 'text/css', wasm: 'application/wasm',
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', svg: 'image/svg+xml', gif: 'image/gif', woff2: 'font/woff2', mp4: 'video/mp4' };
const leases = new Map<string, { release: () => void; settled: Promise<unknown> }>();
const lockName = (base: string) => `folia-web-mod:${base}`;

// Shared Web Locks keep another tab's running version alive while unused versions are reclaimed.
const holdFiles = async (base: string) => {
    if (leases.has(base)) return;
    let release = () => {};
    const released = new Promise<void>(resolve => { release = resolve; });
    let acquired = () => {};
    let failed: (error: unknown) => void = () => {};
    const ready = new Promise<void>((resolve, reject) => { acquired = resolve; failed = reject; });
    const settled = navigator.locks.request(lockName(base), { mode: 'shared' }, async () => {
        acquired();
        await released;
    }).catch(failed);
    leases.set(base, { release, settled });
    try { await ready; }
    catch (error) { leases.delete(base); throw error; }
};

const workerAnswers = (worker: ServiceWorker): Promise<boolean> => new Promise(resolve => {
    const channel = new MessageChannel();
    const finish = (ready: boolean) => { clearTimeout(timer); channel.port1.close(); resolve(ready); };
    const timer = setTimeout(() => finish(false), 1500);
    channel.port1.onmessage = event => finish(event.data === 'ready');
    worker.postMessage('folia-web-mods-ready', [channel.port2]);
});

export const ensureBrowserModWorker = async () => {
    if (!('serviceWorker' in navigator) || !('locks' in navigator) || !window.isSecureContext) throw new Error('web-mod-worker');
    const registration = await navigator.serviceWorker.getRegistration();
    if (registration && navigator.serviceWorker.controller && await workerAnswers(navigator.serviceWorker.controller)) return;
    await registration?.update();
    await new Promise<void>((resolve, reject) => {
        const check = () => {
            const controller = navigator.serviceWorker.controller;
            if (controller) void workerAnswers(controller).then(ready => { if (ready) { cleanup(); resolve(); } });
        };
        const cleanup = () => { clearTimeout(timer); navigator.serviceWorker.removeEventListener('controllerchange', check); };
        const timer = setTimeout(() => { cleanup(); reject(new Error('web-mod-worker')); }, 15000);
        navigator.serviceWorker.addEventListener('controllerchange', check);
        check();
    });
};

export const publishBrowserModFiles = async (id: string, digest: string, files: Record<string, Uint8Array>): Promise<string> => {
    await ensureBrowserModWorker();
    const base = `${location.origin}${PREFIX}${id}/${digest.slice('sha256:'.length)}/`;
    await holdFiles(base);
    const cache = await caches.open(CACHE_NAME);
    for (const [path, bytes] of Object.entries(files)) {
        const url = base + path.split('/').map(encodeURIComponent).join('/');
        await cache.put(url, new Response(new Uint8Array(bytes).buffer, { headers: { 'Content-Type': MIME[path.split('.').at(-1) ?? ''] ?? 'application/octet-stream', 'X-Content-Type-Options': 'nosniff' } }));
    }
    return base;
};

export const pruneBrowserModFiles = async (activeBases: ReadonlySet<string>, id?: string) => {
    for (const [base, lease] of leases) {
        if (activeBases.has(base)) continue;
        lease.release();
        await lease.settled;
        leases.delete(base);
    }
    if (!('locks' in navigator)) return;
    const cache = await caches.open(CACHE_NAME);
    const requests = await cache.keys();
    const roots = new Set(requests.flatMap(request => {
        const url = new URL(request.url);
        const match = /^\/__folia_mods\/([a-z0-9-]+)\/[a-f0-9]{64}\//.exec(url.pathname);
        return match && (!id || match[1] === id) ? [url.origin + match[0]] : [];
    }));
    for (const base of roots) {
        if (activeBases.has(base)) continue;
        await navigator.locks.request(lockName(base), { mode: 'exclusive', ifAvailable: true }, async lock => {
            if (!lock) return;
            for (const request of requests) if (request.url.startsWith(base)) await cache.delete(request);
        });
    }
};

export const removeBrowserModFiles = (id: string) => pruneBrowserModFiles(new Set(leases.keys()), id);
