import { BrowserAiError, redactAiText, resolveBrowserConnection, settingsForBrowserForm, withBrowserAiDeadline } from './browserConnection';
import { readBoundedText } from './browserResponse';

// The official adapter supplies catalogue fields and pagination; this shell bounds browser IO.
export const listBrowserAiModels = async (payload: AiConnectionTestPayload, signal?: AbortSignal): Promise<AiModelListResult> => {
    let suggestedModels: string[] | undefined;
    try {
        const settings = settingsForBrowserForm({ ...payload, model: payload.model || 'catalogue' });
        const { adapter, url, apiKey, headers } = resolveBrowserConnection(settings);
        suggestedModels = adapter.suggestedModels;
        const catalogue = adapter.models;
        if (!catalogue) return { ok: false, errorKind: 'empty', suggestedModels };
        url.pathname = catalogue.path ?? url.pathname.replace(/\/models\/[^/]+:generateContent$|\/(?:chat\/completions|messages)$/, '') + '/models';
        for (const [key, value] of Object.entries(catalogue.query ?? {})) url.searchParams.set(key, value);
        return await withBrowserAiDeadline(signal, 30_000, async requestSignal => {
            const models = new Map<string, { id: string; name: string }>();
            const cursors = new Set<string>();
            for (let page = 0; page < 20; page += 1) {
                const response = await fetch(url.toString(), { headers, signal: requestSignal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' });
                if (!response.ok) return { ok: false, status: response.status, errorKind: response.status === 401 || response.status === 403 ? 'auth' as const : 'http' as const, suggestedModels };
                const json = JSON.parse(await readBoundedText(response, requestSignal)) as unknown;
                if (!json || typeof json !== 'object') throw new SyntaxError('Malformed model catalogue');
                const rows = catalogue.rows(json) as unknown;
                if (!Array.isArray(rows)) throw new SyntaxError('Malformed model catalogue');
                for (const row of rows as unknown[]) {
                    if (!row || typeof row !== 'object') continue;
                    const rawId = catalogue.id(row);
                    const id = typeof rawId === 'string' ? rawId.replace(/^models\//, '').trim() : '';
                    if (!id || id.length > 256 || /[\u0000-\u001f]/.test(id) || id.includes(apiKey) || !catalogue.keep(row, id)) continue;
                    const name = catalogue.name(row);
                    models.set(id, { id, name: redactAiText(typeof name === 'string' ? name : id, apiKey).slice(0, 256) });
                    if (models.size > 2000) throw new RangeError('Oversized model catalogue');
                }
                const cursor = catalogue.next?.(json, rows, page);
                if (!cursor) return models.size ? { ok: true, models: [...models.values()] } : { ok: false, errorKind: 'empty' as const, suggestedModels };
                if (typeof cursor.value !== 'string' || !cursor.value || cursor.value.includes(apiKey) || cursors.has(cursor.value)) throw new SyntaxError('Invalid model cursor');
                cursors.add(cursor.value);
                url.searchParams.set(cursor.param, cursor.value);
            }
            throw new RangeError('Too many model pages');
        });
    } catch (error) {
        if (signal?.aborted) throw error;
        const kind = error instanceof BrowserAiError ? error.kind : 'invalid';
        return { ok: false, errorKind: kind, suggestedModels };
    }
};
