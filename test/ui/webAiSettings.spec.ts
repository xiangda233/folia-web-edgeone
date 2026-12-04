import { expect, test, type Page } from '@playwright/test';
import { APP_VERSION, GUIDE_VERSION_STORAGE_KEY } from '../helpers/appState';

// Real browser and original settings components; provider HTTP is mocked, never a live API claim.
const row = (page: Page, id: string) => page.locator(`[data-settings-row="${id}"]`);
const openAi = (page: Page) => page.evaluate(async () => {
    const path = '/src/stores/useSettingsModalStore.ts';
    const { useSettingsModalStore } = await import(/* @vite-ignore */ path);
    useSettingsModalStore.getState().openSettings('options', 'ai');
});
const boot = async (page: Page) => {
    await page.addInitScript(([version, guideKey]) => {
        if (!sessionStorage.getItem('web-ai-seeded')) {
            localStorage.clear();
            localStorage.setItem('folia_app_language', 'en');
            localStorage.setItem('default_theme_daylight', 'false');
            localStorage.setItem('static_mode', 'true');
            localStorage.setItem('reduce_motion_uiMicroMotion', 'true');
            localStorage.setItem('library_suite_prompt_seen', 'true');
            localStorage.setItem(guideKey, version);
            sessionStorage.setItem('web-ai-seeded', 'true');
        }
    }, [APP_VERSION, GUIDE_VERSION_STORAGE_KEY]);
    await page.goto('/?skipStartup');
    await page.locator('button').first().waitFor({ timeout: 60_000 });
    await openAi(page);
    await expect(row(page, 'aiProvider').getByRole('combobox')).toBeVisible();
};

test('web official AI form saves independent provider settings, tests unsaved values and clears keys', async ({ page }) => {
    const requests: { url: string; key?: string; body: Record<string, unknown> | null }[] = [];
    await page.route('https://api.deepseek.com/**', async route => {
        requests.push({ url: route.request().url(), key: route.request().headers().authorization, body: route.request().postDataJSON() as Record<string, unknown> | null });
        if (route.request().method() === 'GET') await route.fulfill({ json: { data: [{ id: 'model-from-catalogue' }] } });
        else await route.fulfill({ json: { model: 'deepseek-flash', choices: [{ finish_reason: 'stop', message: { content: 'hello browser' } }] } });
    });
    await boot(page);
    expect(await page.evaluate(() => Boolean(window.electron))).toBe(false);
    await expect(row(page, 'aiProvider').getByRole('combobox')).toContainText('DeepSeek');
    await row(page, 'openaiApiKey').locator('input').fill('browser-ui-test-key');
    await row(page, 'openaiApiTemperature').locator('input').fill('1.1');
    await row(page, 'openaiApiStream').getByRole('switch').click();
    await expect(row(page, 'useSystemProxyAI').getByRole('switch')).toBeDisabled();
    await page.getByRole('button', { name: 'Test connection', exact: true }).click();
    await expect(page.getByRole('status')).toContainText('Connected');
    expect(requests[0].key).toBe('Bearer browser-ui-test-key');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await expect(row(page, 'openaiApiKey').locator('input')).toHaveValue('');
    await row(page, 'openaiApiModel').getByRole('button', { name: /Fetch models/ }).click();
    await expect.poll(() => requests.some(request => request.url.endsWith('/models'))).toBe(true);
    await page.reload(); await openAi(page);
    await expect(row(page, 'openaiApiTemperature').locator('input')).toHaveValue('1.1');
    await expect(row(page, 'openaiApiStream').getByRole('switch')).toHaveAttribute('aria-checked', 'true');
    await row(page, 'aiProvider').getByRole('combobox').click();
    await page.getByRole('option', { name: 'Google Gemini', exact: true }).click();
    await row(page, 'geminiApiKey').locator('input').fill('gemini-ui-test-key');
    await page.getByRole('button', { name: 'Save', exact: true }).click();
    await row(page, 'aiProvider').getByRole('combobox').click();
    await page.getByRole('option', { name: 'DeepSeek', exact: true }).click();
    await expect(row(page, 'openaiApiTemperature').locator('input')).toHaveValue('1.1');
    await row(page, 'openaiApiKey').getByRole('button', { name: 'Clear', exact: true }).click();
    const profiles = await page.evaluate(() => JSON.parse(localStorage.getItem('folia_web_ai_v1') || '{}').profiles as Record<string, { settings: Record<string, unknown> }>);
    expect(profiles.deepseek.settings.OPENAI_API_KEY).toBe('');
    expect(profiles.gemini.settings.GEMINI_API_KEY).toBe('gemini-ui-test-key');
});

test('web AI navigation, search, manual model entry and mobile layout use official controls', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await boot(page);
    await row(page, 'aiProvider').getByRole('combobox').focus();
    await row(page, 'aiProvider').getByRole('combobox').press('ArrowDown');
    await expect(row(page, 'aiProvider').getByRole('combobox')).toHaveAttribute('aria-expanded', 'true');
    const menu = page.getByRole('listbox');
    const bounds = await menu.boundingBox();
    expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390).toBe(true);
    await row(page, 'aiProvider').getByRole('combobox').press('End');
    await row(page, 'aiProvider').getByRole('combobox').press('Enter');
    await row(page, 'openaiApiUrl').locator('input').fill('https://custom.example/v1');
    await row(page, 'openaiApiModel').getByRole('combobox').click();
    await row(page, 'openaiApiModel').getByRole('combobox').press('End');
    await row(page, 'openaiApiModel').getByRole('combobox').press('Enter');
    await page.getByRole('textbox', { name: /Enter manually/ }).fill('custom-model');
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.getByRole('listbox')).toHaveCount(0);
    await row(page, 'aiProvider').scrollIntoViewIfNeeded();
    await page.screenshot({ path: '../edgeone-local/ai-web-mobile.png', fullPage: true });
    await page.setViewportSize({ width: 1440, height: 1100 });
    await expect(page.getByPlaceholder('Search settings')).toBeVisible();
    await row(page, 'aiProvider').scrollIntoViewIfNeeded();
    await page.screenshot({ path: '../edgeone-local/ai-web-desktop.png', fullPage: true });
    const search = page.getByPlaceholder('Search settings');
    await search.fill('AI provider');
    await expect(page.getByText('AI Provider', { exact: true }).first()).toBeVisible();
});
