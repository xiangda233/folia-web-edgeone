// Serves only versioned package files populated after the host verifies their official signature.
// Imported by the existing PWA worker; it does not register another worker at the application's scope.
(() => {
    const prefix = '/__folia_mods/';
    const cacheName = 'folia-web-mod-files-v1';
    self.addEventListener('message', event => {
        if (event.data === 'folia-web-mods-ready') event.ports[0]?.postMessage('ready');
    });
    self.addEventListener('fetch', event => {
        const url = new URL(event.request.url);
        if (url.origin !== self.location.origin || !url.pathname.startsWith(prefix)) return;
        event.respondWith((async () => {
            if (event.request.method !== 'GET') return new Response('', { status: 405 });
            const cache = await caches.open(cacheName);
            return await cache.match(event.request) ?? new Response('Mod file not found', { status: 404 });
        })());
    });
})();
