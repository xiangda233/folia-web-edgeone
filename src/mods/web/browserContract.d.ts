declare module 'virtual:folium-web-contract' {
    import type { ModHostRangeState, ModRuntimeInfo } from '@/mods/types';

    // The virtual module exposes the desktop manifest validator and signing keys without Node dependencies.
    export type BrowserManifest = Pick<ModRuntimeInfo, 'id' | 'name' | 'author' | 'description' | 'permissions' | 'experimental' | 'embedOrigins' | 'folia' | 'contexts' | 'locales'> & {
        version: string; folium: 1 | 2; client: string | null; main: string | null; depends: string[]; sources: unknown;
    };
    export function validateManifest(value: unknown): { ok: true; value: BrowserManifest } | { ok: false; errors: string[] };
    export function classifyHostRange(version: string, range: string): ModHostRangeState;
    export const TRUSTED_SIGNING_KEYS: ReadonlyArray<{ keyId: string; label: string; publicKey: JsonWebKey; revoked: boolean; channel?: string }>;
    export const REVOKED_MOD_DIGESTS: readonly string[];
}
