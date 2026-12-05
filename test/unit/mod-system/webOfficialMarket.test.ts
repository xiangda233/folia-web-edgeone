import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { unzipSync, zipSync, strToU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import rawEntry from '../../fixtures/folium-web/aurora-entry.json';
import { normalizeBrowserCatalog, marketUrl } from '../../../src/mods/web/browserMarketCatalog';
import { browserCompatibility } from '../../../src/mods/web/browserCompatibility';
import { verifyBrowserPackage } from '../../../src/mods/web/browserModPackage';

// Pinned package from https://folium-compound.cielaniska.top/downloads/sample-aurora-visualizer-1.0.1.zip.
// The real official signature pins the browser verifier to the desktop signing protocol.
const archive = new Uint8Array(fs.readFileSync(new URL('../../fixtures/folium-web/aurora-1.0.1.zip', import.meta.url)));
const catalog = () => normalizeBrowserCatalog({ format: 'folium-market-catalog', version: 3, mods: [rawEntry, rawEntry] });
const entry = catalog().mods[0];
const checksum = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const recatalog = (bytes: Uint8Array) => ({ ...entry, download: { ...entry.download, sha256: checksum(bytes), size: bytes.byteLength } });

describe('official browser mod market', () => {
    it('normalizes and deduplicates the official catalog without allowing off-origin package or readme URLs', () => {
        expect(catalog().mods).toHaveLength(1);
        expect(entry.download.url).toMatch(/^https:\/\/folium-compound\.cielaniska\.top\/downloads\//);
        expect(marketUrl('https://other.test/downloads/a.zip', '/downloads/')).toBeNull();
        expect(marketUrl('https://name:secret@folium-compound.cielaniska.top/readmes/a.md', '/readmes/')).toBeNull();
        expect(normalizeBrowserCatalog({ format: 'folium-market-catalog', version: 3, mods: [{ ...rawEntry, download: { ...rawEntry.download, url: 'https://other.test/downloads/a.zip' } }] }).mods).toHaveLength(0);
    });

    it('distinguishes renderer mods, desktop permissions, sources, dependencies and host version mismatches', () => {
        expect(browserCompatibility(entry)).toBe('compatible');
        expect(browserCompatibility({ ...entry, hasMain: true })).toBe('desktop');
        expect(browserCompatibility({ ...entry, permissions: ['net.fetch'] })).toBe('desktop');
        expect(browserCompatibility({ ...entry, kind: 'source' })).toBe('desktop');
        expect(browserCompatibility({ ...entry, depends: ['other@^1.0.0'] })).toBe('desktop');
        expect(browserCompatibility({ ...entry, hostRange: 'expired' })).toBe('version');
    });

    it('verifies a real official ZIP and creates runtime metadata from its signed manifest', async () => {
        const verified = await verifyBrowserPackage(archive, { ...entry, permissions: ['playback.control'], name: 'untrusted catalog name' });
        expect(verified.runtime.signature).toMatchObject({ status: 'verified', keyId: 'folium-2026-1' });
        expect(verified.runtime.permissions).toEqual([]);
        expect(verified.runtime.name).toBe('虹光歌词动画（样例）');
        expect(verified.client).toBe('client.mjs');
        expect(verified.files['client.mjs']).toBeInstanceOf(Uint8Array);
    });

    it('rejects transport corruption before extraction', async () => {
        const corrupt = archive.slice();
        corrupt[10] ^= 1;
        await expect(verifyBrowserPackage(corrupt, entry)).rejects.toThrow('market-checksum-mismatch');
    });

    it('rejects modified client code even if a changed catalog supplies its new archive checksum', async () => {
        const files = unzipSync(archive);
        const client = Object.keys(files).find(path => path.endsWith('/client.mjs') || path === 'client.mjs')!;
        files[client] = strToU8('export default () => {};');
        const changed = zipSync(files);
        await expect(verifyBrowserPackage(changed, recatalog(changed))).rejects.toThrow('market-digest-mismatch');
    });

    it('rejects a modified signature and archive traversal paths', async () => {
        const files = unzipSync(archive);
        const signature = Object.keys(files).find(path => path.endsWith('folium.sig.json'))!;
        const signed = JSON.parse(new TextDecoder().decode(files[signature])) as { signature: string };
        signed.signature = 'A'.repeat(88);
        files[signature] = strToU8(JSON.stringify(signed));
        const changed = zipSync(files);
        await expect(verifyBrowserPackage(changed, recatalog(changed))).rejects.toThrow('market-signature-invalid');
        const traversal = zipSync({ '../client.mjs': strToU8('bad') });
        await expect(verifyBrowserPackage(traversal, recatalog(traversal))).rejects.toThrow('web-mod-archive');
    });
});
