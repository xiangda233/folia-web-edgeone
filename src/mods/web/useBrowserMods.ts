import { create } from 'zustand';
import { readStoredString, removeStoredKey } from '@/stores/storagePrimitives';
import { listBrowserMods, removeBrowserMod, saveBrowserMod, type BrowserModFile } from './browserModStorage';
import { activateBrowserMods, prepareBrowserMod, AURORA_ID, type PreparedBrowserMod } from './browserModActivation';
import { downloadBrowserPackage } from './browserModPackage';
import { browserCompatibility } from './browserCompatibility';
import { removeBrowserModFiles } from './browserModFiles';
import type { ModMarketEntry } from '../types';
import { allowsBrowserMod, BROWSER_MOD_POLICY_KEY, readBrowserModPolicy, writeBrowserModPolicy, type BrowserModPolicy } from './browserModPolicy';

// Serializes browser installs and keeps package bytes, approval state and the Folium registry in step.
type Answer = { ok: boolean; error?: string };
type BrowserMods = BrowserModPolicy & {
    ready: boolean;
    busy: boolean;
    installed: boolean;
    enabled: boolean;
    error: boolean;
    lastError: string | null;
    setBrowserModSystemEnabled: (enabled: boolean) => Promise<Answer>;
    setBrowserCommunityModsEnabled: (enabled: boolean) => Promise<Answer>;
    install: (id?: string, entry?: ModMarketEntry) => Promise<Answer>;
    toggle: (id?: string, enabled?: boolean) => Promise<Answer>;
    uninstall: (id?: string) => Promise<Answer>;
};

const prepared = new Map<string, PreparedBrowserMod>();
let initialization: Promise<void> | undefined;
let policyRefreshPending = false;
const flags = () => ({ installed: prepared.has(AURORA_ID), enabled: prepared.get(AURORA_ID)?.runtime.enabled ?? false });
const activate = () => activateBrowserMods(prepared, readBrowserModPolicy());
const requireAllowed = () => {
    const policy = readBrowserModPolicy();
    if (!allowsBrowserMod(policy)) throw new Error(policy.systemEnabled ? 'web-mod-community-off' : 'web-mod-system-off');
};

const operate = async (change: () => Promise<void>): Promise<Answer> => {
    await initBrowserMods();
    if (useBrowserMods.getState().busy) return { ok: false, error: 'web-mod-busy' };
    useBrowserMods.setState({ busy: true, error: false, lastError: null });
    try {
        await change();
        return { ok: true };
    } catch (error) {
        console.warn('[WebMods] Mod operation failed', error);
        const message = error instanceof Error ? error.message : 'web-mod-operation';
        useBrowserMods.setState({ error: true, lastError: message });
        return { ok: false, error: message };
    } finally {
        useBrowserMods.setState({ busy: false, ...flags() });
        if (policyRefreshPending) {
            policyRefreshPending = false;
            void refreshBrowserModPolicy();
        }
    }
};

const refreshBrowserModPolicy = async () => {
    if (useBrowserMods.getState().busy) {
        policyRefreshPending = true;
        return;
    }
    await operate(async () => {
        useBrowserMods.setState(readBrowserModPolicy());
        await activate();
    });
};

const updatePolicy = (key: keyof BrowserModPolicy, enabled: boolean) => operate(async () => {
    const next = { ...readBrowserModPolicy(), [key]: enabled };
    writeBrowserModPolicy(next);
    useBrowserMods.setState(next);
    await activate();
});

export const useBrowserMods = create<BrowserMods>(() => ({
    ...readBrowserModPolicy(),
    setBrowserModSystemEnabled: enabled => updatePolicy('systemEnabled', enabled),
    setBrowserCommunityModsEnabled: enabled => updatePolicy('communityEnabled', enabled),
    ready: false, busy: false, installed: false, enabled: false, error: false, lastError: null,
    install: (id, entry) => operate(async () => {
        requireAllowed();
        const modId = id ?? AURORA_ID;
        const previous = prepared.get(modId)?.file ?? null;
        let file: BrowserModFile;
        if (!id) {
            if (prepared.has(modId)) return;
            const pkg = await import('./auroraPackage');
            file = { version: pkg.version, source: pkg.source, enabled: false };
        } else {
            if (!entry || entry.id !== id || browserCompatibility(entry) !== 'compatible') throw new Error('web-mod-incompatible');
            const archive = await downloadBrowserPackage(entry);
            file = { version: entry.version, source: '', enabled: false, archive, entry };
        }
        const next = await prepareBrowserMod(modId, file);
        requireAllowed();
        await saveBrowserMod(modId, file, previous);
        prepared.set(modId, next);
        await activate();
    }),
    toggle: (id = AURORA_ID, enabled) => operate(async () => {
        const item = prepared.get(id);
        if (!item) throw new Error('market-mod-not-found');
        const before = item.file;
        const next = { ...before, enabled: enabled ?? !before.enabled };
        if (next.enabled) requireAllowed();
        if (next.enabled && item.files) {
            const { ensureBrowserModWorker } = await import('./browserModFiles');
            await ensureBrowserModWorker();
            requireAllowed();
        }
        await saveBrowserMod(id, next, before);
        item.file = next;
        try {
            await activate();
            if (item.runtime.status === 'error') throw new Error(item.runtime.error ?? 'web-mod-start');
        } catch (error) {
            item.file = before;
            let failure = error;
            try { await saveBrowserMod(id, before, next); }
            catch (rollbackError) { failure = rollbackError; }
            await activate();
            throw failure;
        }
    }),
    uninstall: (id = AURORA_ID) => operate(async () => {
        const item = prepared.get(id);
        if (!item) return;
        await removeBrowserMod(id, item.file);
        prepared.delete(id);
        await activate();
        for (const key of ['visualizer_mode', 'visualizer_background_mode']) {
            if (readStoredString(key)?.startsWith(`mod:${id}:`)) removeStoredKey(key);
        }
        try { await removeBrowserModFiles(id); } catch (error) { console.info('[WebMods] Cache cleanup deferred', error); }
    }),
}));

/** Restore packages in the background, independently of network availability and the initial player screen. */
export const initBrowserMods = (): Promise<void> => initialization ??= (async () => {
    if (window.electron) return;
    try {
        useBrowserMods.setState(readBrowserModPolicy());
        window.addEventListener('storage', event => {
            if (event.key === BROWSER_MOD_POLICY_KEY || event.key === null) void refreshBrowserModPolicy();
        });
        for (const [id, file] of await listBrowserMods()) {
            try { prepared.set(id, await prepareBrowserMod(id, file)); }
            catch (error) { console.warn(`[WebMods] Stored mod ${id} failed verification`, error); }
        }
        await activate();
    } catch (error) {
        console.warn('[WebMods] Browser mod initialization failed', error);
        useBrowserMods.setState({ error: true, lastError: 'web-mod-operation' });
    } finally {
        useBrowserMods.setState({ ready: true, ...flags() });
    }
})();
