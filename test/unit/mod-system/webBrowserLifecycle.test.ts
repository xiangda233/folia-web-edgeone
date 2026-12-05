// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import fs from 'node:fs';
import path from 'node:path';
import { webcrypto } from 'node:crypto';
import { afterAll, describe, expect, it, vi } from 'vitest';
import rawEntry from '../../fixtures/folium-web/aurora-entry.json';
import { normalizeBrowserCatalog } from '../../../src/mods/web/browserMarketCatalog';
import { useBrowserMods } from '../../../src/mods/web/useBrowserMods';
import { useModsStore } from '../../../src/mods/useModsStore';
import * as storage from '../../../src/mods/web/browserModStorage';
import type * as ClientLoader from '../../../src/mods/runtime/clientLoader';

// Exercises real signature verification and IndexedDB commits while replacing only browser module execution.
const flags = vi.hoisted(() => ({ startFails: false, duringReconcile: null as (() => Promise<void>) | null }));
vi.mock('../../../src/mods/runtime/clientLoader', async importOriginal => ({
    ...await importOriginal<typeof ClientLoader>(),
    reconcileFoliumClients: async () => {
        const action = flags.duringReconcile;
        flags.duringReconcile = null;
        await action?.();
    },
    getFoliumClientStart: () => ({ state: flags.startFails ? 'failed' : 'started', ms: 1 }),
}));
vi.mock('../../../src/mods/web/browserModFiles', () => ({
    ensureBrowserModWorker: async () => {},
    publishBrowserModFiles: async () => 'http://localhost/__folia_mods/package/',
    removeBrowserModFiles: async () => {},
    pruneBrowserModFiles: async () => {},
}));
afterAll(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('browser market persistence', () => {
    it('preserves a working install on corrupt updates or storage failure and rolls back a failed enable', async () => {
        vi.stubGlobal('crypto', webcrypto);
        const archive = new Uint8Array(fs.readFileSync(path.resolve('test/fixtures/folium-web/aurora-1.0.1.zip')));
        const fetcher = vi.fn(async () => new Response(new Uint8Array(archive).buffer));
        vi.stubGlobal('fetch', fetcher);
        const entry = normalizeBrowserCatalog({ format: 'folium-market-catalog', version: 3, mods: [rawEntry] }).mods[0];
        const state = useBrowserMods.getState;
        const installed = () => useModsStore.getState().mods.find(mod => mod.id === entry.id);
        expect(state()).toMatchObject({ systemEnabled: false, communityEnabled: false });
        expect(await state().install(entry.id, entry)).toMatchObject({ ok: false, error: 'web-mod-system-off' });
        expect(await state().setBrowserModSystemEnabled(true)).toEqual({ ok: true });
        expect(await state().install(entry.id, entry)).toMatchObject({ ok: false, error: 'web-mod-community-off' });
        expect(fetcher).not.toHaveBeenCalled();
        expect(await state().setBrowserCommunityModsEnabled(true)).toEqual({ ok: true });
        expect(await state().install(entry.id, entry)).toEqual({ ok: true });
        expect(installed()).toMatchObject({ enabled: false, signature: { status: 'verified' } });
        expect(await state().toggle(entry.id, true)).toEqual({ ok: true });
        expect(installed()).toMatchObject({ enabled: true, status: 'loaded' });

        expect(await state().setBrowserCommunityModsEnabled(false)).toEqual({ ok: true });
        expect(installed()).toMatchObject({ enabled: false, status: 'disabled', clientUrl: null });
        expect(await storage.readBrowserMod(entry.id)).toMatchObject({ enabled: true });
        expect(await state().toggle(entry.id, true)).toMatchObject({ ok: false, error: 'web-mod-community-off' });
        expect(await state().install(entry.id, entry)).toMatchObject({ ok: false, error: 'web-mod-community-off' });
        expect(fetcher).toHaveBeenCalledTimes(1);
        expect(await state().setBrowserCommunityModsEnabled(true)).toEqual({ ok: true });
        expect(installed()).toMatchObject({ enabled: true, status: 'loaded' });

        expect(await state().setBrowserModSystemEnabled(false)).toEqual({ ok: true });
        expect(installed()).toMatchObject({ enabled: false, status: 'disabled', clientUrl: null });
        expect(await state().toggle(entry.id, true)).toMatchObject({ ok: false, error: 'web-mod-system-off' });
        expect(await storage.readBrowserMod(entry.id)).toMatchObject({ enabled: true });
        expect(await state().setBrowserModSystemEnabled(true)).toEqual({ ok: true });
        expect(installed()).toMatchObject({ enabled: true, status: 'loaded' });

        fetcher.mockResolvedValueOnce(new Response(new Uint8Array([1, 2, 3])));
        expect(await state().install(entry.id, entry)).toMatchObject({ ok: false });
        expect(installed()).toMatchObject({ enabled: true, status: 'loaded' });
        expect(await storage.readBrowserMod(entry.id)).toMatchObject({ enabled: true, version: entry.version });

        vi.spyOn(storage, 'saveBrowserMod').mockRejectedValueOnce(new Error('Quota exceeded'));
        expect(await state().install(entry.id, entry)).toMatchObject({ ok: false });
        expect(installed()).toMatchObject({ enabled: true, status: 'loaded' });
        expect(await storage.readBrowserMod(entry.id)).toMatchObject({ enabled: true });

        expect(await state().toggle(entry.id, false)).toEqual({ ok: true });
        flags.startFails = true;
        expect(await state().toggle(entry.id, true)).toMatchObject({ ok: false, error: 'web-mod-start' });
        expect(await storage.readBrowserMod(entry.id)).toMatchObject({ enabled: false });
        expect(installed()).toMatchObject({ enabled: false, status: 'disabled' });
        flags.startFails = false;
        expect(await state().install(entry.id, entry)).toEqual({ ok: true });
        expect(installed()).toMatchObject({ enabled: false });

        const beforeExternalChange = (await storage.readBrowserMod(entry.id))!;
        const externalUpdate = { ...beforeExternalChange, version: '2.0.0', entry: { ...entry, version: '2.0.0' } };
        await storage.saveBrowserMod(entry.id, externalUpdate);
        expect(await state().toggle(entry.id, true)).toMatchObject({ ok: false, error: 'web-mod-stale' });
        expect(await state().uninstall(entry.id)).toMatchObject({ ok: false, error: 'web-mod-stale' });
        expect(await storage.readBrowserMod(entry.id)).toMatchObject({ version: '2.0.0' });
        await storage.removeBrowserMod(entry.id);
        expect(await state().toggle(entry.id, true)).toMatchObject({ ok: false, error: 'web-mod-stale' });
        expect(await storage.readBrowserMod(entry.id)).toBeUndefined();

        await storage.saveBrowserMod(entry.id, beforeExternalChange);
        flags.startFails = true;
        flags.duringReconcile = () => storage.removeBrowserMod(entry.id);
        expect(await state().toggle(entry.id, true)).toMatchObject({ ok: false, error: 'web-mod-stale' });
        expect(await storage.readBrowserMod(entry.id)).toBeUndefined();
        flags.startFails = false;
        await storage.saveBrowserMod(entry.id, beforeExternalChange);
        expect(await state().uninstall(entry.id)).toEqual({ ok: true });
        expect(await storage.readBrowserMod(entry.id)).toBeUndefined();
        expect(installed()).toBeUndefined();
    });
});
