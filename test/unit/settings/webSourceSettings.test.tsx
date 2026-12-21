// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import SourcesPage from '@/components/modal/settings/pages/SourcesPage';
import { SettingsPageContext, type SettingsPageContextValue } from '@/components/modal/settings/pages/settingsPageContext';
import { registerWebSource as registerBodian } from '@/services/onlineMusic/web/bodian';
import { registerWebSource as registerQishui } from '@/services/onlineMusic/web/qishui';
import { omni } from '@/services/onlineMusic/omni';
import { sourceSwitchedOff } from '@/services/onlineMusic/sourceReadiness';
import { getSourceState, setSourceStates } from '@/services/onlineMusic/sourceStates';
import { restoreWebSourceSettings, switchWebSourceSetting } from '@/services/onlineMusic/web/sourceSettings';

let root: ReturnType<typeof createRoot> | undefined;
let host: HTMLElement;

beforeAll(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); });

afterEach(async () => {
    await act(async () => root?.unmount());
    host?.remove();
    root = undefined;
    localStorage.clear();
    setSourceStates({});
});

describe('web Sources settings', () => {
    it('keeps an absent source out of anonymous fallback without enabling unsupported matching', () => {
        localStorage.setItem('folia.web.sourceStates', JSON.stringify({ qq: 'disabled', missing: 'matching' }));
        restoreWebSourceSettings();
        expect(sourceSwitchedOff('qq')).toBe(true);
        expect(getSourceState('missing')).toBe('enabled');
    });

    it('uses the original rows for both sources and persists a single browser toggle', async () => {
        registerBodian();
        registerQishui();
        const ctx = { isElectron: false } as SettingsPageContextValue;
        host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
        await act(async () => root!.render(
            <SettingsPageContext.Provider value={ctx}><SourcesPage /></SettingsPageContext.Provider>,
        ));
        const button = (id: string, state: string) =>
            host.querySelector<HTMLElement>(`[data-source-row="${id}"]`)!.closest('.st-row')!
                .querySelector<HTMLButtonElement>(`[data-source-state="${state}"]`)!;
        expect(button('bodian', 'enabled').getAttribute('aria-pressed')).toBe('true');
        expect(button('qishui', 'enabled').getAttribute('aria-pressed')).toBe('true');
        expect(host.querySelector('[data-settings-row="sourceInstallZip"]')).toBeNull();
        await act(async () => button('qishui', 'disabled').click());
        expect(button('qishui', 'disabled').getAttribute('aria-pressed')).toBe('true');
        expect(omni.isProviderShown('qishui')).toBe(false);
        expect(omni.isProviderShown('bodian')).toBe(true);
        await act(async () => {
            setSourceStates({});
            restoreWebSourceSettings();
        });
        expect(getSourceState('qishui')).toBe('disabled');
        await act(async () => button('qishui', 'enabled').click());
        expect(omni.isProviderShown('qishui')).toBe(true);
        expect(switchWebSourceSetting('not-registered', 'disabled')).toMatchObject({ ok: false, error: 'source-not-found' });
    });
});
