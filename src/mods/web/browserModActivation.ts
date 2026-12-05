import manifest from '../../../mods/sample-aurora-visualizer/mod.json';
import { getFoliumClientStart, reconcileFoliumClients } from '../runtime/clientLoader';
import { restoreSavedFoliumSelections } from '../runtime/missingEntries';
import type { ModRuntimeInfo } from '../types';
import { useModsStore } from '../useModsStore';
import { useVisualizerSettingsStore } from '@/stores/useVisualizerSettingsStore';
import { verifyBrowserPackage } from './browserModPackage';
import { publishBrowserModFiles, pruneBrowserModFiles } from './browserModFiles';
import type { BrowserModFile } from './browserModStorage';
import { allowsBrowserMod, type BrowserModPolicy } from './browserModPolicy';

// Adapts verified browser packages to the existing Folium loader and retains pre-market Aurora installs.
export const AURORA_ID = manifest.id;
export type PreparedBrowserMod = { file: BrowserModFile; runtime: ModRuntimeInfo; files?: Record<string, Uint8Array>; client?: string; base?: string };
let legacyDispose: (() => void) | undefined;

export const prepareBrowserMod = async (id: string, file: BrowserModFile): Promise<PreparedBrowserMod> => {
    if (file.archive && file.entry) {
        if (file.entry.id !== id || file.entry.version !== file.version) throw new Error('market-id-mismatch');
        const verified = await verifyBrowserPackage(file.archive, file.entry);
        return { file, ...verified };
    }
    if (id !== AURORA_ID) throw new Error('web-mod-manifest');
    return { file, runtime: { id, name: manifest.name, version: file.version, author: manifest.author, description: manifest.description,
        permissions: [], experimental: [], embedOrigins: [], folia: null, hasMain: false, clientUrl: null,
        status: 'disabled', error: null, enabled: file.enabled, trustStale: false, devSource: false, tier: 'user', kind: 'standard', uninstallable: true,
        signature: { status: 'unsigned', reason: null, keyId: null, keyLabel: null, signedAt: null } } };
};

export const activateBrowserMods = async (prepared: Map<string, PreparedBrowserMod>, policy: BrowserModPolicy) => {
    const canStart = (item: PreparedBrowserMod | undefined) => Boolean(item?.file.enabled && allowsBrowserMod(policy));
    const aurora = prepared.get(AURORA_ID);
    const builtInAuroraActive = canStart(aurora) && !aurora?.files;
    if (legacyDispose && !builtInAuroraActive) { legacyDispose(); legacyDispose = undefined; }
    if (builtInAuroraActive && !legacyDispose) {
        const pkg = await import('./auroraPackage');
        legacyDispose = pkg.register(AURORA_ID);
    }
    const mods: ModRuntimeInfo[] = [];
    for (const [id, item] of prepared) {
        const enabled = canStart(item);
        let clientUrl: string | null = null;
        let error: string | null = null;
        if (enabled && item.files && item.client && item.file.entry) {
            try {
                item.base ??= await publishBrowserModFiles(id, item.file.entry.digest, item.files);
                clientUrl = item.base + item.client.split('/').map(encodeURIComponent).join('/');
            } catch (cause) {
                console.warn(`[WebMods] Package files for ${id} are unavailable`, cause);
                error = cause instanceof Error ? cause.message : 'web-mod-worker';
            }
        }
        item.runtime = { ...item.runtime, enabled, status: error ? 'error' : enabled ? 'loaded' : 'disabled',
            error: error ?? (policy.systemEnabled && !policy.communityEnabled ? 'community-off' : null), clientUrl };
        mods.push(item.runtime);
    }
    await reconcileFoliumClients(mods, 'main');
    for (const mod of mods) {
        if (mod.clientUrl && getFoliumClientStart(mod.id)?.state === 'failed') { mod.status = 'error'; mod.error = 'web-mod-start'; }
    }
    useModsStore.setState({ mods });
    const activeBases = new Set(Array.from(prepared.values()).flatMap(item => item.runtime.clientUrl && item.base ? [item.base] : []));
    try { await pruneBrowserModFiles(activeBases); }
    catch (error) { console.info('[WebMods] Unused package cache cleanup deferred', error); }
    for (const item of prepared.values()) if (!item.runtime.enabled || !item.runtime.clientUrl) item.base = undefined;
    const visualizer = useVisualizerSettingsStore.getState();
    const suspended = (mode: string | null) => mode?.startsWith('mod:') && !canStart(prepared.get(mode.split(':')[1]));
    if (suspended(visualizer.visualizerMode)) useVisualizerSettingsStore.setState({ visualizerMode: 'classic' });
    if (suspended(visualizer.visualizerBackgroundMode)) useVisualizerSettingsStore.setState({ visualizerBackgroundMode: null });
    restoreSavedFoliumSelections();
};
