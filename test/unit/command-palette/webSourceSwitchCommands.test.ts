// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type * as ModsIpc from '@/mods/ipc';
import type * as SourceSwitches from '@/mods/runtime/sourceSwitches';
import { registerWebSource } from '@/services/onlineMusic/web/bodian';
import { getSourceState, setSourceStates } from '@/services/onlineMusic/sourceStates';
import { restoreWebSourceSettings, switchWebSourceSetting } from '@/services/onlineMusic/web/sourceSettings';
import * as registry from '@/components/command-palette/commandRegistry';
import { installSourceSwitchCommands, runSourceSwitch } from '@/components/command-palette/sourceSwitchCommandsInstaller';

// Browser commands must follow the same persisted source states as the Sources settings page.
const desktop = vi.hoisted(() => ({ getSourceStates: vi.fn(), switchSourceState: vi.fn(), stopPlaybackOfSources: vi.fn() }));
vi.mock('@/mods/ipc', async importOriginal => ({
    ...(await importOriginal<typeof ModsIpc>()), getSourceStates: desktop.getSourceStates,
}));
vi.mock('@/mods/runtime/sourceSwitches', async importOriginal => ({
    ...(await importOriginal<typeof SourceSwitches>()),
    switchSourceState: desktop.switchSourceState, stopPlaybackOfSources: desktop.stopPlaybackOfSources,
}));

afterEach(() => {
    localStorage.clear();
    setSourceStates({});
    vi.unstubAllGlobals();
});

describe('web source commands', () => {
    it('opens Sources on the web and switches browser states without calling desktop IPC', async () => {
        vi.stubGlobal('electron', undefined);
        registerWebSource();
        const settings = registry.COMMAND_PALETTE_COMMANDS.find(command => command.id === 'settings-sources')!;
        expect(settings.platform).toBeUndefined();
        const openSettings = vi.fn();
        await settings.execute('', { settings: { openSettings } } as never);
        expect(openSettings).toHaveBeenCalledWith('options', 'sources');
        installSourceSwitchCommands();
        const ids = () => registry.COMMAND_PALETTE_COMMANDS.map(command => command.id);
        expect(ids()).toContain('source-disable-bodian');
        expect(ids()).not.toContain('source-enable-bodian');
        const target = { sourceId: 'bodian', state: 'enabled' as const, threeStates: false, name: () => 'Bodian' };
        await runSourceSwitch(target, 'disabled');
        expect(desktop.stopPlaybackOfSources).toHaveBeenCalledWith(['bodian']);
        expect(desktop.getSourceStates).not.toHaveBeenCalled();
        expect(desktop.switchSourceState).not.toHaveBeenCalled();
        expect(getSourceState('bodian')).toBe('disabled');
        expect(ids()).toContain('source-enable-bodian');
        expect(ids()).not.toContain('source-disable-bodian');
        setSourceStates({});
        restoreWebSourceSettings();
        expect(getSourceState('bodian')).toBe('disabled');
        switchWebSourceSetting('bodian', 'enabled');
        expect(ids()).toContain('source-disable-bodian');
        expect(ids()).not.toContain('source-enable-bodian');
    });
});
