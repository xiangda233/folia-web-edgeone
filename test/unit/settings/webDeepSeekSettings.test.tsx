// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import AiProviderSettings from '../../../src/components/modal/settings/pages/ai/AiProviderSettings';
import { SettingsPageContext, type SettingsPageContextValue } from '../../../src/components/modal/settings/pages/settingsPageContext';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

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
    it('restores the original Folia settings kit with DeepSeek-only fields', async () => {
        await renderWeb();

        expect(host.textContent).toContain('options.aiServiceProviders');
        expect(host.textContent).toContain('options.aiApiKey');
        expect(host.textContent).toContain('options.aiApiUrl');
        expect(host.textContent).toContain('options.aiModel');
        expect(host.textContent).toContain('options.webDeepSeekLocalStorage');
        expect(host.textContent).toContain('options.aiProvider');
        expect(host.textContent).toContain('DeepSeek');
        expect(host.textContent).not.toContain('options.geminiApiKey');
        expect(buttons().find(button => button.textContent === 'options.aiTestConnection')?.disabled).toBe(true);
        expect(buttons().find(button => button.textContent === 'options.save')?.disabled).toBe(true);
    });

    it('does not expose the desktop AI settings UI in the web branch', async () => {
        await renderWeb();

        expect(host.textContent).not.toContain('options.useSystemProxyAI');
        expect(host.textContent).not.toContain('options.openaiApiStream');
        expect(host.textContent).not.toContain('options.openaiApiTemperature');
    });
});
