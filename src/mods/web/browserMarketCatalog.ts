import { FOLIUM_MARKET_ORIGIN } from '../folium/shared';
import { classifyHostRange } from 'virtual:folium-web-contract';
import type { ModAwesomeEntry, ModMarketCatalog, ModMarketCatalogResult, ModMarketEntry, ModMarketOwner } from '../types';

// Reads the public market over CORS; package trust is checked separately against the host's signing keys.
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown, limit = 2000): string | null => typeof value === 'string' && value.trim() ? value.trim().slice(0, limit) : null;
const list = (value: unknown): string[] => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string' && item.length <= 200).slice(0, 64) : [];
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];

export const marketUrl = (value: unknown, prefix: string): string | null => {
    if (typeof value !== 'string') return null;
    try {
        const url = new URL(value, FOLIUM_MARKET_ORIGIN);
        return url.origin === FOLIUM_MARKET_ORIGIN && !url.username && !url.password && url.pathname.startsWith(prefix) ? url.href : null;
    } catch { return null; }
};

export const browserMarketResourceUrl = (value: unknown, prefix: '/downloads/' | '/readmes/'): string | null => {
    const url = marketUrl(value, prefix);
    return url ? `/api/mod-market?path=${encodeURIComponent(new URL(url).pathname)}` : null;
};

const external = (value: unknown): string | null => {
    try {
        const url = new URL(String(value));
        return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
    } catch { return null; }
};
const owners = (value: unknown): ModMarketOwner[] => array(value).flatMap(item => {
    const owner = record(item);
    const login = text(typeof item === 'string' ? item : owner.login, 200);
    return login ? [{ login, url: external(owner.url) }] : [];
}).slice(0, 16);
const idOf = (value: unknown): string | null => typeof value === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(value) ? value : null;

export const normalizeBrowserCatalog = (value: unknown): ModMarketCatalog => {
    const raw = record(value);
    if (raw.format !== 'folium-market-catalog' || ![2, 3].includes(Number(raw.version)) || !Array.isArray(raw.mods)) throw new Error('market-catalog-format');
    const seen = new Set<string>();
    const mods: ModMarketEntry[] = raw.mods.flatMap(value => {
        const entry = record(value);
        const id = idOf(entry.id);
        const version = text(entry.version, 64);
        const download = record(entry.download);
        const url = marketUrl(download.url, '/downloads/');
        if (!id || seen.has(id) || !version || !/^\d+\.\d+\.\d+$/.test(version) || !url
            || !/^[a-f0-9]{64}$/.test(String(download.sha256)) || !/^sha256:[a-f0-9]{64}$/.test(String(entry.digest))) return [];
        seen.add(id);
        const preview = record(entry.preview);
        const previewUrl = marketUrl(preview.url, '/previews/');
        const folia = text(entry.folia, 80);
        return [{
            id, version, name: text(entry.name, 120) ?? id, author: text(entry.author, 120), description: text(entry.description),
            origin: entry.origin === 'official' ? 'official' : 'community', channel: entry.channel === 'beta' ? 'beta' : 'release',
            kind: entry.kind === 'source' ? 'source' : 'standard', category: text(entry.category, 40), tags: list(entry.tags),
            permissions: list(entry.permissions), experimental: list(entry.experimental), embedOrigins: list(entry.embedOrigins), depends: list(entry.depends),
            folia, hasMain: entry.hasMain === true, owners: owners(entry.owners), source: external(entry.source),
            repository: external(entry.repository) ?? external(entry.source), bugs: external(entry.bugs),
            readmeUrl: marketUrl(entry.readme, '/readmes/'), keyLabel: text(entry.keyLabel, 200), keyId: text(entry.keyId, 64),
            signedAt: text(entry.signedAt, 64), addedAt: text(entry.addedAt, 40), updatedAt: text(entry.updatedAt ?? entry.signedAt, 64),
            digest: String(entry.digest), download: { url, sha256: String(download.sha256), size: Number(download.size) > 0 ? Number(download.size) : null },
            preview: previewUrl ? { url: previewUrl, width: Number(preview.width) || null, height: Number(preview.height) || null } : null,
            page: `${FOLIUM_MARKET_ORIGIN}/#mod-${id}`,
            hostRange: folia ? classifyHostRange(typeof __APP_VERSION__ === 'undefined' ? '0.8.2' : __APP_VERSION__, folia) : 'ok',
            communityBlocked: false,
        } satisfies ModMarketEntry];
    });
    const awesomeSeen = new Set<string>();
    const awesome: ModAwesomeEntry[] = array(raw.awesome).flatMap(value => {
        const entry = record(value);
        const id = idOf(entry.id);
        const url = external(entry.url);
        if (!id || awesomeSeen.has(id) || !url) return [];
        awesomeSeen.add(id);
        return [{ id, url, download: null, name: text(entry.name, 120) ?? id, description: text(entry.description), category: text(entry.category, 40),
            kind: ['source', 'plugin', 'app', 'tool'].includes(String(entry.kind)) ? entry.kind as ModAwesomeEntry['kind'] : 'other',
            homepage: external(entry.homepage), bugs: external(entry.bugs), owners: owners(entry.owners), tags: list(entry.tags),
            addedAt: text(entry.addedAt, 40), updatedAt: text(entry.updatedAt ?? entry.addedAt, 40) }];
    });
    return { version: Number(raw.version), commit: text(raw.commit, 64), origin: FOLIUM_MARKET_ORIGIN, mods, awesome,
        categories: array(raw.categories).flatMap(value => {
            const entry = record(value);
            const id = idOf(entry.id);
            const label = record(entry.label);
            return id ? [{ id, label: { 'zh-CN': text(label['zh-CN'] ?? label.zh, 40) ?? id, en: text(label.en, 40) ?? id } }] : [];
        }) };
};

export const fetchMarketText = async (url: string, maxBytes: number): Promise<string> => {
    const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(15000) });
    if (!response.ok) throw new Error(`market-http:${response.status}`);
    const reader = response.body?.getReader();
    if (!reader) throw new Error('market-empty-response');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > maxBytes) throw new Error('market-too-large');
            chunks.push(value);
        }
    } finally { await reader.cancel(); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return new TextDecoder().decode(bytes);
};

let cached: Extract<ModMarketCatalogResult, { ok: true }> | null = null;
let pending: Promise<ModMarketCatalogResult> | null = null;
export const getBrowserMarketCatalog = (options?: { force?: boolean }): Promise<ModMarketCatalogResult> => {
    if (!options?.force && cached?.fetchedAt && Date.now() - cached.fetchedAt < 300000) return Promise.resolve(cached);
    return pending ??= (async () => {
        try {
            const catalog = normalizeBrowserCatalog(JSON.parse(await fetchMarketText(`${FOLIUM_MARKET_ORIGIN}/catalog.json`, 8 * 1024 * 1024)));
            cached = { ok: true, catalog, stale: false, fetchedAt: Date.now() };
            return cached;
        } catch (error) {
            console.warn('[WebMods] Market catalog read failed', error);
            return cached ? { ...cached, stale: true, error: 'market-offline' } : { ok: false, error: 'market-offline' };
        } finally { pending = null; }
    })();
};

export const getBrowserMarketReadme = async (url: string) => {
    const allowed = browserMarketResourceUrl(url, '/readmes/');
    if (!allowed) return { ok: false, error: 'market-readme-url' };
    try { return { ok: true, text: await fetchMarketText(allowed, 256 * 1024) }; }
    catch { return { ok: false, error: 'market-readme-failed' }; }
};
