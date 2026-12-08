import type { ModSourceStatesPayload } from '../../../mods/types';
import { readStoredString, setStoredString } from '../../../stores/storagePrimitives';
import { getOnlineMusicProvider, listOnlineMusicProviders } from '../providerRegistry';
import { canSourceMatchOnly, getSourceState, getSourceStates, setSourceStates, type SourceState } from '../sourceStates';

const STORAGE_KEY = 'folia.web.sourceStates';

function readWebStates(): Record<string, unknown> {
    try {
        const saved: unknown = JSON.parse(readStoredString(STORAGE_KEY) ?? '{}');
        return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved as Record<string, unknown> : {};
    } catch { return {}; }
}

/** Restore the browser's choices before the main UI starts reading its provider lists. */
export function restoreWebSourceSettings(): void {
    if (typeof window === 'undefined' || window.electron) return;
    const saved = readWebStates();
    const registered = listOnlineMusicProviders();
    setSourceStates(Object.fromEntries(registered.flatMap(({ id }) => {
        const choice = Object.hasOwn(saved, id) ? saved[id] : undefined;
        return choice === 'disabled' || (choice === 'matching' && canSourceMatchOnly(id)) ? [[id, choice]] : [];
    })));
}

export function readWebSourceSettings(): ModSourceStatesPayload {
    return {
        states: { ...getSourceStates() },
        sources: listOnlineMusicProviders().map(({ id }) => ({
            sourceId: id, modId: null, tier: 'builtin', state: getSourceState(id),
            keepForMatching: false, takeover: false, loaded: true, mainState: 'none',
        })),
    };
}

/** Only change browser visibility/matching preferences; never sign out or clear anyone's data. */
export function switchWebSourceSetting(sourceId: string, state: SourceState): {
    ok: boolean; error?: string;
} & Partial<ModSourceStatesPayload> {
    if (!getOnlineMusicProvider(sourceId)) return { ok: false, error: 'source-not-found' };
    if (!['enabled', 'matching', 'disabled'].includes(state)) return { ok: false, error: 'unknown' };
    if (state === 'matching' && !canSourceMatchOnly(sourceId)) {
        return { ok: false, error: 'source-cannot-match-only' };
    }
    const next = { ...getSourceStates(), [sourceId]: state };
    // Keep choices for a source temporarily left out of this site's current bundle.
    try { setStoredString(STORAGE_KEY, JSON.stringify({ ...readWebStates(), ...next })); }
    catch { return { ok: false, error: 'unknown' }; }
    setSourceStates(next);
    return { ok: true, ...readWebSourceSettings() };
}
