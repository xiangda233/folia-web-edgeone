// Bridges a backpressured stream to the existing PWA worker and the browser's download manager.
const PROTOCOL = 'folia-audio-download-v1';

const workerAnswers = (worker: ServiceWorker): Promise<boolean> => new Promise(resolve => {
    const channel = new MessageChannel();
    const finish = (ready: boolean) => { clearTimeout(timer); channel.port1.close(); resolve(ready); };
    const timer = setTimeout(() => finish(false), 1000);
    channel.port1.onmessage = event => finish(event.data === 'ready');
    try { worker.postMessage({ type: PROTOCOL, action: 'probe' }, [channel.port2]); }
    catch { finish(false); }
});

export const getBrowserDownloadWorker = async (): Promise<ServiceWorker | null> => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator) || !window.isSecureContext) return null;
    try {
        const registration = await navigator.serviceWorker.getRegistration();
        if (!registration) return null;
        if (registration.active && await workerAnswers(registration.active)) return registration.active;
        // An older PWA can update without replacing its registration or clearing the offline cache.
        await registration.update();
        const deadline = Date.now() + 8000;
        while (Date.now() < deadline) {
            if (registration.active && await workerAnswers(registration.active)) return registration.active;
            await new Promise(resolve => setTimeout(resolve, 250));
        }
    } catch (error) { console.warn('[AudioDownload] Browser download worker unavailable', error); }
    return null;
};

export const saveBrowserDownload = (worker: ServiceWorker, stream: ReadableStream<Uint8Array>, fileName: string, mimeType: string): Promise<void> => new Promise((resolve, reject) => {
    const channel = new MessageChannel();
    const reader = stream.getReader();
    const id = crypto.randomUUID();
    const frame = document.createElement('iframe');
    frame.hidden = true;
    let settled = false;
    let pending = false;
    let timer: ReturnType<typeof setTimeout>;
    const heartbeat = setInterval(() => worker.postMessage({ type: PROTOCOL, action: 'ping' }), 15_000);
    const finish = (error?: unknown) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        clearInterval(heartbeat);
        channel.port1.close();
        frame.remove();
        void reader.cancel(error).catch(() => {}).finally(() => reader.releaseLock());
        if (error) reject(error instanceof Error ? error : new Error('Browser download cancelled'));
        else resolve();
    };
    const resetTimer = () => {
        clearTimeout(timer);
        timer = setTimeout(() => { channel.port1.postMessage({ type: 'error' }); finish(new Error('Browser download timed out')); }, 120_000);
    };
    channel.port1.onmessage = (event: MessageEvent<{ type?: string }>) => {
        if (settled) return;
        resetTimer();
        if (event.data.type === 'ready') {
            frame.src = `/__folia_download/${id}`;
            document.body.appendChild(frame);
        } else if (event.data.type === 'pull' && !pending) {
            pending = true;
            void reader.read().then(result => {
                pending = false;
                if (settled) return;
                if (result.done) channel.port1.postMessage({ type: 'end' });
                else {
                    // Copy only the current chunk, because a prefix can share its backing buffer.
                    const bytes = new Uint8Array(result.value).buffer;
                    channel.port1.postMessage({ type: 'chunk', bytes }, [bytes]);
                }
            }).catch((error: unknown) => { channel.port1.postMessage({ type: 'error' }); finish(error); });
        } else if (event.data.type === 'complete') finish();
        else if (event.data.type === 'cancel' || event.data.type === 'error') finish(new Error('Browser download interrupted'));
    };
    channel.port1.onmessageerror = () => finish(new Error('Invalid browser download response'));
    resetTimer();
    try { worker.postMessage({ type: PROTOCOL, action: 'download', id, fileName, mimeType }, [channel.port2]); }
    catch (error) { finish(error); }
});
