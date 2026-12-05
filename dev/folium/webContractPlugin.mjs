import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { rolldown } from 'rolldown';

// Bundles the host's pure CommonJS manifest helpers and public keys for the browser, without duplicating them.
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const ID = 'virtual:folium-web-contract';
const RESOLVED = `\0${ID}`;
const ENTRY = '\0folium-web-contract-entry';
const watched = ['manifest.cjs', 'deprecated.cjs', 'trustedKeys.cjs', 'foliumShared.json'].map(name => path.join(ROOT, 'electron/modSystem', name));

export const webContractPlugin = () => {
    let code;
    return {
        name: 'folium-web-contract',
        resolveId(id) { if (id === ID) return RESOLVED; },
        async load(id) {
            if (id !== RESOLVED) return;
            watched.forEach(file => this.addWatchFile(file));
            code ??= (async () => {
                const bundle = await rolldown({
                    input: ENTRY, platform: 'browser',
                    plugins: [{
                        name: 'folium-web-contract-entry',
                        resolveId(id) { if (id === ENTRY) return id; },
                        load(id) {
                            if (id !== ENTRY) return;
                            return `import manifest from ${JSON.stringify(path.join(ROOT, 'electron/modSystem/manifest.cjs'))};
import keys from ${JSON.stringify(path.join(ROOT, 'electron/modSystem/trustedKeys.cjs'))};
export const { validateManifest, classifyHostRange } = manifest;
export const { TRUSTED_SIGNING_KEYS, REVOKED_MOD_DIGESTS } = keys;`;
                        },
                    }],
                });
                try { return (await bundle.generate({ format: 'es' })).output[0].code; }
                finally { await bundle.close(); }
            })();
            return await code;
        },
        watchChange(id) { if (watched.includes(id)) code = undefined; },
    };
};
