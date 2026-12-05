// @vitest-environment jsdom
import { MessageChannel } from 'node:worker_threads';
import { afterAll, describe, expect, it, vi } from 'vitest';
import { publishBrowserModFiles, pruneBrowserModFiles } from '../../../src/mods/web/browserModFiles';

// Cache collection releases old local versions while respecting the shared lock held by another tab.
afterAll(() => vi.unstubAllGlobals());

describe('browser package cache collection', () => {
    it('reclaims old updates without deleting a version used in another tab', async () => {
        const entries = new Map<string, Response>();
        const held = new Map<string, number>();
        const foreign = new Set<string>();
        const locks = {
            request: async (name: string, options: { mode: string; ifAvailable?: boolean }, callback: (lock: object | null) => Promise<unknown>) => {
                if (options.ifAvailable && (held.get(name) || foreign.has(name))) return await callback(null);
                held.set(name, (held.get(name) ?? 0) + 1);
                try { return await callback({ name }); }
                finally { held.set(name, (held.get(name) ?? 1) - 1); }
            },
        };
        vi.stubGlobal('navigator', { locks, serviceWorker: {
            getRegistration: async () => ({}),
            controller: { postMessage: (_message: string, ports: MessagePort[]) => ports[0].postMessage('ready') },
        } });
        vi.stubGlobal('MessageChannel', MessageChannel);
        Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
        vi.stubGlobal('caches', { open: async () => ({
            put: async (url: string, response: Response) => { entries.set(url, response); },
            keys: async () => Array.from(entries.keys()).map(url => new Request(url)),
            delete: async (request: Request) => entries.delete(request.url),
        }) });
        const files = { 'client.mjs': new TextEncoder().encode('export default () => {};') };
        const old = await publishBrowserModFiles('fixture', `sha256:${'a'.repeat(64)}`, files);
        const current = await publishBrowserModFiles('fixture', `sha256:${'b'.repeat(64)}`, files);
        foreign.add(`folia-web-mod:${old}`);
        await pruneBrowserModFiles(new Set([current]));
        expect(entries.has(`${old}client.mjs`)).toBe(true);
        expect(entries.has(`${current}client.mjs`)).toBe(true);
        foreign.clear();
        await pruneBrowserModFiles(new Set([current]));
        expect(entries.has(`${old}client.mjs`)).toBe(false);
        expect(entries.has(`${current}client.mjs`)).toBe(true);
        await pruneBrowserModFiles(new Set());
        expect(entries.size).toBe(0);
        expect(Array.from(held.values()).every(count => count === 0)).toBe(true);
    });
});
