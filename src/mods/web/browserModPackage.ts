import { unzip, strFromU8 } from 'fflate';
import { validateManifest, classifyHostRange, TRUSTED_SIGNING_KEYS, REVOKED_MOD_DIGESTS } from 'virtual:folium-web-contract';
import type { ModMarketEntry, ModRuntimeInfo } from '../types';
import { browserCompatibility, browserRuntimeInfo } from './browserCompatibility';
import { browserMarketResourceUrl } from './browserMarketCatalog';

// Verifies official packages before their files can be served to the Folium client loader.
const MAX_BYTES = 96 * 1024 * 1024;
const encoder = new TextEncoder();
const sha256 = async (bytes: Uint8Array) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer)), byte => byte.toString(16).padStart(2, '0')).join('');
const safePath = (path: string) => path.length > 0 && !/[\\\u0000-\u001f?#%:]/.test(path) && !path.startsWith('/') && path.split('/').every(part => part !== '.' && part !== '..' && part !== '');

const extract = (archive: Uint8Array): Promise<Record<string, Uint8Array>> => new Promise((resolve, reject) => {
    let size = 0;
    const seen = new Set<string>();
    unzip(archive, { filter: file => {
        const name = file.name.replace(/\/$/, '').normalize('NFC');
        size += file.originalSize;
        if (!safePath(name) || seen.has(name) || seen.size >= 2000 || size > MAX_BYTES || file.originalSize > 64 * 1024 * 1024) throw new Error('web-mod-archive');
        seen.add(name);
        return !file.name.endsWith('/');
    } }, (error, files) => error ? reject(error) : resolve(files));
});

export const verifyBrowserPackage = async (archive: Uint8Array, entry: ModMarketEntry) => {
    if (archive.byteLength > MAX_BYTES || (entry.download.size !== null && entry.download.size !== archive.byteLength)
        || await sha256(archive) !== entry.download.sha256) throw new Error('market-checksum-mismatch');
    const extracted = await extract(archive);
    const roots = Object.keys(extracted).filter(path => path === 'mod.json' || path.endsWith('/mod.json'));
    if (roots.length !== 1) throw new Error('web-mod-manifest');
    const root = roots[0].slice(0, -'mod.json'.length);
    const files = new Map<string, Uint8Array>();
    for (const [path, bytes] of Object.entries(extracted)) {
        if (!path.startsWith(root)) throw new Error('web-mod-archive');
        const normalized = path.slice(root.length).normalize('NFC');
        if (files.has(normalized)) throw new Error('web-mod-archive');
        files.set(normalized, bytes);
    }
    const manifestBytes = files.get('mod.json');
    if (!manifestBytes) throw new Error('web-mod-manifest');
    const checked = validateManifest(JSON.parse(strFromU8(manifestBytes)));
    if (!checked.ok) throw new Error('web-mod-manifest');
    const manifest = checked.value;
    if (manifest.id !== entry.id || manifest.version !== entry.version || typeof manifest.client !== 'string' || !files.has(manifest.client)) throw new Error('market-id-mismatch');
    const runtime: ModRuntimeInfo = { ...browserRuntimeInfo(entry, false), name: manifest.name, author: manifest.author, description: manifest.description,
        permissions: manifest.permissions, experimental: manifest.experimental, embedOrigins: manifest.embedOrigins,
        folia: manifest.folia, folium: manifest.folium, hasMain: Boolean(manifest.main), contexts: manifest.contexts,
        kind: manifest.sources ? 'source' : 'standard', locales: manifest.locales };
    if (browserCompatibility({ ...runtime, kind: runtime.kind ?? 'standard', depends: manifest.depends,
        hostRange: manifest.folia ? classifyHostRange(typeof __APP_VERSION__ === 'undefined' ? '0.8.2' : __APP_VERSION__, manifest.folia) : 'ok' }) !== 'compatible'
        || (manifest.contexts && !manifest.contexts.includes('main'))) throw new Error('web-mod-incompatible');
    const signatureBytes = files.get('folium.sig.json');
    if (!signatureBytes || signatureBytes.byteLength > 16384) throw new Error('market-signature-invalid');
    const signature = JSON.parse(strFromU8(signatureBytes)) as Record<string, unknown>;
    const fields = ['modId', 'modVersion', 'digest', 'keyId', 'signedAt', 'signature'];
    if (signature.format !== 'folium-signature' || signature.version !== 1 || fields.some(field => typeof signature[field] !== 'string' || /[\r\n]/.test(signature[field]))
        || signature.modId !== manifest.id || signature.modVersion !== manifest.version || signature.digest !== entry.digest) throw new Error('market-signature-invalid');
    const key = TRUSTED_SIGNING_KEYS.find(key => key.keyId === signature.keyId);
    if (!key || key.revoked || (key.channel !== undefined && key.channel !== 'release' && key.channel !== 'beta')
        || REVOKED_MOD_DIGESTS.includes(entry.digest)) throw new Error('market-signature-invalid');
    const lines = await Promise.all(Array.from(files).filter(([path]) => path !== 'folium.sig.json' && !['.DS_Store', 'Thumbs.db', 'desktop.ini'].includes(path.split('/').at(-1) ?? ''))
        .sort(([left], [right]) => left < right ? -1 : left > right ? 1 : 0).map(async ([path, bytes]) => `${await sha256(bytes)} ${path}\n`));
    if (`sha256:${await sha256(encoder.encode(lines.join('')))}` !== entry.digest) throw new Error('market-digest-mismatch');
    const message = ['folium-signature/1', ...['modId', 'modVersion', 'digest', 'keyId', 'signedAt'].map(field => `${field}=${String(signature[field])}`), ''].join('\n');
    const publicKey = await crypto.subtle.importKey('jwk', key.publicKey, 'Ed25519', false, ['verify']);
    const signed = Uint8Array.from(atob(String(signature.signature)), char => char.charCodeAt(0));
    if (!await crypto.subtle.verify('Ed25519', publicKey, signed.buffer, encoder.encode(message))) throw new Error('market-signature-invalid');
    const beta = key.channel === 'beta';
    if ((beta ? 'beta' : 'release') !== entry.channel) throw new Error('market-signature-invalid');
    runtime.signature = { status: beta ? 'beta' : 'verified', reason: null, keyId: key.keyId, keyLabel: key.label, signedAt: String(signature.signedAt) };
    return { files: Object.fromEntries(files), runtime, client: manifest.client };
};

export const downloadBrowserPackage = async (entry: ModMarketEntry): Promise<Uint8Array> => {
    const url = browserMarketResourceUrl(entry.download.url, '/downloads/');
    if (!url || (entry.download.size ?? 0) > MAX_BYTES) throw new Error('web-mod-archive');
    const response = await fetch(url, { credentials: 'omit', redirect: 'error', signal: AbortSignal.timeout(180000) });
    if (!response.ok) {
        const reason = response.headers.get('x-folia-market-error') ?? '';
        throw new Error(`market-download-failed: HTTP ${response.status}${/^market-[a-z-]{1,48}$/.test(reason) ? ` (${reason})` : ''}`);
    }
    if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new Error('web-mod-archive');
    const reader = response.body?.getReader();
    if (!reader) throw new Error('market-download-failed');
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
        for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            size += value.byteLength;
            if (size > MAX_BYTES) throw new Error('web-mod-archive');
            chunks.push(value);
        }
    } finally { await reader.cancel(); }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return bytes;
};
