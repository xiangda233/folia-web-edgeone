// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { hasVisualizerMode } from '../../../src/components/visualizer/registry';
import { useBrowserMods } from '../../../src/mods/web/useBrowserMods';
import { BROWSER_MOD_POLICY_KEY, readBrowserModPolicy } from '../../../src/mods/web/browserModPolicy';

const files = vi.hoisted(() => new Map<string, unknown>());
const fail = vi.hoisted(() => ({ write: false }));

vi.mock('../../../src/mods/web/browserModStorage', () => ({
    listBrowserMods: async () => Array.from(files.entries()),
    readBrowserMod: async (id: string) => files.get(id),
    saveBrowserMod: async (id: string, file: unknown) => {
        if (fail.write) throw new Error('Quota exceeded');
        files.set(id, file);
    },
    removeBrowserMod: async (id: string) => { files.delete(id); },
}));

describe('audited browser mods', () => {
    it('defaults both switches off and keeps an explicitly stored choice', () => {
        localStorage.removeItem(BROWSER_MOD_POLICY_KEY);
        expect(readBrowserModPolicy()).toEqual({ systemEnabled: false, communityEnabled: false });
        localStorage.setItem(BROWSER_MOD_POLICY_KEY, 'invalid');
        expect(readBrowserModPolicy()).toEqual({ systemEnabled: false, communityEnabled: false });
        localStorage.setItem(BROWSER_MOD_POLICY_KEY, JSON.stringify({ version: 2, systemEnabled: true, communityEnabled: true }));
        expect(readBrowserModPolicy()).toEqual({ systemEnabled: true, communityEnabled: true });
        localStorage.removeItem(BROWSER_MOD_POLICY_KEY);
    });

    it('stores the local package, registers only when enabled, and rolls back on a storage failure', async () => {
        const id = 'sample-aurora-visualizer';
        const mode = `mod:${id}:aurora-text`;
        const state = useBrowserMods.getState;
        // An old implicit opt-in does not count, even if its previous default was saved.
        localStorage.setItem(BROWSER_MOD_POLICY_KEY, JSON.stringify({ systemEnabled: true, communityEnabled: true }));
        expect(readBrowserModPolicy()).toEqual({ systemEnabled: true, communityEnabled: false });
        expect(await state().install()).toMatchObject({ ok: false, error: 'web-mod-community-off' });
        await state().setBrowserCommunityModsEnabled(true);
        await state().install();
        expect(state()).toMatchObject({ installed: true, enabled: false });
        expect(files.get(id)).toMatchObject({ version: '1.0.1', enabled: false, source: expect.stringContaining('mountAurora') });
        expect(hasVisualizerMode(mode)).toBe(false);

        fail.write = true;
        await state().toggle();
        expect(state()).toMatchObject({ installed: true, enabled: false, error: true });
        expect(hasVisualizerMode(mode)).toBe(false);

        fail.write = false;
        await state().toggle();
        expect(state()).toMatchObject({ installed: true, enabled: true, error: false });
        expect(hasVisualizerMode(mode)).toBe(true);

        await state().setBrowserCommunityModsEnabled(false);
        expect(hasVisualizerMode(mode)).toBe(false);
        expect(files.get(id)).toMatchObject({ enabled: true });
        await state().setBrowserCommunityModsEnabled(true);
        expect(hasVisualizerMode(mode)).toBe(true);
        await state().setBrowserModSystemEnabled(false);
        expect(hasVisualizerMode(mode)).toBe(false);
        expect(files.get(id)).toMatchObject({ enabled: true });
        await state().setBrowserModSystemEnabled(true);
        expect(hasVisualizerMode(mode)).toBe(true);
        await state().setBrowserCommunityModsEnabled(true);

        await state().toggle();
        expect(hasVisualizerMode(mode)).toBe(false);
        expect(files.get(id)).toMatchObject({ enabled: false });

        await state().toggle();
        await state().uninstall();
        expect(state()).toMatchObject({ installed: false, enabled: false, error: false });
        expect(hasVisualizerMode(mode)).toBe(false);
        expect(files.has(id)).toBe(false);
    });
});
