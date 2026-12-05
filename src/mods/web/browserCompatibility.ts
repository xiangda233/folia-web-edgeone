import type { ModMarketEntry, ModRuntimeInfo } from '../types';

// Browser support covers renderer APIs; desktop transports and dependent mod graphs remain desktop-only.
const WEB_PERMISSIONS = new Set(['playback.control', 'playback.queue', 'stageLayers', 'ui.stage', 'net.embed', 'equalizer.control', 'visualizer.mode', 'visualizer.tuning', 'visualizer.beatEffects']);
const WEB_EXPERIMENTAL = new Set(['ponder.targets', 'omni.hooks', 'player.layout']);

export const browserCompatibility = (mod: Pick<ModMarketEntry, 'hasMain' | 'kind' | 'permissions' | 'depends' | 'experimental' | 'hostRange'>): 'compatible' | 'desktop' | 'version' => {
    if (mod.hasMain || mod.kind === 'source' || mod.depends.length || mod.permissions.some(permission => !WEB_PERMISSIONS.has(permission))
        || mod.experimental.some(name => !WEB_EXPERIMENTAL.has(name))) return 'desktop';
    return mod.hostRange === 'ok' ? 'compatible' : 'version';
};

export const browserRuntimeInfo = (entry: ModMarketEntry, enabled: boolean): ModRuntimeInfo => ({
    id: entry.id, name: entry.name, version: entry.version, author: entry.author, description: entry.description,
    permissions: entry.permissions, experimental: entry.experimental, embedOrigins: entry.embedOrigins, folia: entry.folia,
    hasMain: entry.hasMain, status: enabled ? 'loaded' : 'disabled', error: null, enabled, trustStale: false,
    signature: { status: 'unsigned', reason: null, keyId: null, keyLabel: null, signedAt: null },
    devSource: false, clientUrl: null, kind: entry.kind, tier: 'user', uninstallable: true, repository: entry.repository, bugs: entry.bugs,
});
