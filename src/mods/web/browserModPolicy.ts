import { readStoredString, setStoredString } from '@/stores/storagePrimitives';

export type BrowserModPolicy = {
    systemEnabled: boolean;
    communityEnabled: boolean;
};

export const BROWSER_MOD_POLICY_KEY = 'folia_web_mod_policy';
const DEFAULT_POLICY: BrowserModPolicy = { systemEnabled: false, communityEnabled: false };

export const readBrowserModPolicy = (): BrowserModPolicy => {
    try {
        const raw = JSON.parse(readStoredString(BROWSER_MOD_POLICY_KEY) ?? 'null') as (Partial<BrowserModPolicy> & { version?: number }) | null;
        // WebMusic defaults both browser switches off. The earlier web build wrote its
        // implicit opt-in without confirmation; do not migrate that to consent.
        return { systemEnabled: raw?.systemEnabled === true, communityEnabled: raw?.version === 2 && raw.communityEnabled === true };
    } catch {
        return { ...DEFAULT_POLICY };
    }
};

export const writeBrowserModPolicy = (policy: BrowserModPolicy) =>
    setStoredString(BROWSER_MOD_POLICY_KEY, JSON.stringify({ version: 2, ...policy }));

/** Like upstream's community gate, non-source user mods require opt-in. The web host only
 * supports that class of user mod; the three built-in sources are registered separately. */
export const allowsBrowserMod = (policy: BrowserModPolicy) => policy.systemEnabled && policy.communityEnabled;
