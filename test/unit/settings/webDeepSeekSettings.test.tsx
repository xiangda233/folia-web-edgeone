// @vitest-environment jsdom
import type * as ReactI18next from 'react-i18next';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { defaultAiSettings, saveWebAiSettings, readWebAiDocument, hasWebAiKey } from '../../../src/stores/useWebAiSettingsStore';
import AiProviderSettings from '../../../src/components/modal/settings/pages/ai/AiProviderSettings';
import { SettingsPageContext, type SettingsPageContextValue } from '../../../src/components/modal/settings/pages/settingsPageContext';

vi.mock('react-i18next', async importOriginal => ({ ...await importOriginal<typeof ReactI18next>(), useTranslation: () => ({ t: (key: string) => key }) }));

let root: ReturnType<typeof createRoot> | null = null;
let host: HTMLDivElement;

const renderWeb = async () => {
    const value = { isElectron: false } as unknown as SettingsPageContextValue;
    if (!root) {
        host = document.createElement('div');
        document.body.append(host);
        root = createRoot(host);
    }
    await act(async () => {
        root!.render(React.createElement(SettingsPageContext.Provider, { value }, React.createElement(AiProviderSettings)));
    });
};

const buttons = () => [...host.querySelectorAll('button')];

beforeAll(() => { (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true; });
afterEach(async () => {
    await act(async () => { root?.unmount(); });
    host?.remove();
    root = null;
    window.localStorage.clear();
    vi.clearAllMocks();
    delete (window as any).electron;
});

describe('web AI settings', () => {
    it('restores the complete official form and original controls in the web build', async () => {
        await renderWeb();

        expect(host.textContent).toContain('options.aiServiceProviders');
        expect(host.textContent).toContain('options.aiApiKey');
        expect(host.querySelector('[role=combobox]')).not.toBeNull();
        expect(host.textContent).toContain('options.aiModel');
        expect(host.textContent).toContain('options.webAiLocalStorage');
        expect(host.textContent).toContain('options.aiProvider');
        expect(host.textContent).toContain('options.aiProvider_deepseek');
        expect(host.textContent).not.toContain('options.geminiApiKey');
        expect(buttons().find(button => button.textContent === 'options.aiTestConnection')?.disabled).toBe(true);
        expect(buttons().find(button => button.textContent === 'options.save')?.disabled).toBe(true);
    });

    it('retains temperature and streaming and disables the desktop proxy honestly', async () => {
        await renderWeb();
        expect(host.textContent).toContain('options.openaiApiStream');
        expect(host.textContent).toContain('options.openaiApiTemperature');
        const switches = [...host.querySelectorAll<HTMLButtonElement>('[role=switch]')];
        expect(switches).toHaveLength(4);
        const [, proxy, colors, icons] = switches;
        expect(proxy.disabled).toBe(true);
        expect(host.textContent).toContain('options.aiThemeWordColors');
        expect(host.textContent).toContain('options.aiThemeLyricsIcons');
        const checked = () => [colors, icons].map(toggle => toggle.getAttribute('aria-checked'));
        expect(checked()).toEqual(['true', 'true']);
        await act(async () => { colors.click(); });
        expect(checked()).toEqual(['false', 'true']);
        await act(async () => { icons.click(); });
        expect(checked()).toEqual(['false', 'false']);
        await act(async () => { colors.click(); icons.click(); });
        expect(checked()).toEqual(['true', 'true']);
        expect(host.textContent).toContain('options.webAiProxyDesc');
    });
    it('clears a saved key and updates the shared availability status', async () => {
        saveWebAiSettings({ ...defaultAiSettings('deepseek'), OPENAI_API_KEY: 'saved-test-key' });
        await renderWeb();
        expect(host.querySelector<HTMLInputElement>('input[type=password]')?.value).toBe('');
        expect(hasWebAiKey()).toBe(true);
        await act(async () => { buttons().find(button => button.textContent === 'options.aiApiKeyClear')!.click(); });
        expect(hasWebAiKey()).toBe(false);
        expect(buttons().find(button => button.textContent === 'options.save')?.disabled).toBe(true);
    });
    it('restores each providers saved model and key status after switching', async () => {
        saveWebAiSettings({ ...defaultAiSettings('deepseek'), OPENAI_API_KEY: 'deep-key', OPENAI_API_MODEL: 'saved-deep-model' });
        saveWebAiSettings({ ...defaultAiSettings('gemini'), GEMINI_API_KEY: 'gem-key', GEMINI_API_MODEL: 'gemini-saved' });
        await renderWeb();
        const provider = () => host.querySelector<HTMLButtonElement>('[role=combobox]')!;
        const pick = async (name: string) => {
            await act(async () => { provider().dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); });
            await act(async () => { [...document.querySelectorAll<HTMLElement>('[role=option]')].find(option => option.textContent === name)!.click(); });
        };
        await pick('options.aiProvider_deepseek');
        expect(host.textContent).toContain('saved-deep-model');
        expect(buttons().some(button => button.textContent === 'options.aiApiKeyClear')).toBe(true);
        await pick('options.aiProvider_gemini');
        expect(host.textContent).toContain('gemini-saved');
        expect(readWebAiDocument().profiles.deepseek!.settings.OPENAI_API_KEY).toBe('deep-key');
        expect(host.querySelector('[data-settings-row="openaiApiTemperature"]')?.closest('.st-unfold')?.hasAttribute('data-open')).toBe(false);
    });
    it('exposes and clears a migrated custom endpoint key in the official form', async () => {
        localStorage.setItem('folia_web_deepseek_ai_v1', JSON.stringify({ apiKey: 'legacy-custom-key', apiUrl: 'https://custom.example/v1', model: 'custom-model' }));
        await renderWeb();
        expect(host.textContent).toContain('options.aiProvider_custom');
        expect(buttons().find(button => button.textContent === 'options.save')?.disabled).toBe(false);
        await act(async () => { buttons().find(button => button.textContent === 'options.aiApiKeyClear')!.click(); });
        expect(hasWebAiKey()).toBe(false);
    });

});
