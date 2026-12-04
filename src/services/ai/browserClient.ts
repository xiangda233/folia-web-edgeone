import { walkAttempts } from '../../../shared/ai/attemptRunner.mjs';
import { budgetFor } from '../../../shared/ai/aiTasks.mjs';
import { buildCompatibleBody, cutOff, exhaustedByReasoning, rejectsCompatibleParameter, withErrorHint } from '../../../shared/ai/compatibleBody.mjs';
import { sendOpenAICompatibleRequest } from '../../../shared/openAICompatibleRequest.mjs';
import { buildThemeSourcePrompt, buildThemeSystemPrompt, getGeminiResponseSchema, THEME_JSON_SCHEMA, THEME_JSON_SCHEMA_NAME, THEME_MAX_OUTPUT_TOKENS } from '../../../shared/ai/themeDefinition.mjs';
import { buildSegmentationSourcePrompt, buildSegmentationSystemPrompt, parseSegmentationResponse, SEGMENTATION_GEMINI_SCHEMA, SEGMENTATION_JSON_SCHEMA, SEGMENTATION_MAX_OUTPUT_TOKENS, SEGMENTATION_SCHEMA_NAME } from '../../../shared/lyricSegmentationPrompt.mjs';
import { hasWebAiKey, readWebAiSettings, webAiKeyOf } from '../../stores/useWebAiSettingsStore';
import { sanitizeDualTheme } from '../themeSanitizer';
import { BrowserAiError, redactAiText, resolveBrowserConnection, settingsForBrowserForm, withBrowserAiDeadline } from './browserConnection';
import { compatibleContentText, readBoundedText, readCompatibleStream, type AiResponse } from './browserResponse';
import type { AiSettings } from './aiSettings';
import type { DualTheme } from '../../types';
import type { AiBodyRequest } from '../../../shared/ai/providerRegistry.mjs';

// The web executor owns fetch only: official adapters, attempt negotiation, prompts and schemas
// are shared with Electron. Every feature (including OBS) uses the active browser profile.
type Request = Omit<AiBodyRequest, 'attempt' | 'budget'> & { answerTokens: number };
type Outcome = { ok: boolean; status: number; content: string | null; exhausted?: boolean; model?: string; errorText?: string; errorBody?: string };

const execute = async (settings: AiSettings, request: Request, externalSignal?: AbortSignal, timeoutMs = 120_000): Promise<Outcome> => {
    const { connection, adapter, url, apiKey, headers } = resolveBrowserConnection(settings);
    const parsedTemperature = Number.parseFloat(settings.OPENAI_API_TEMPERATURE);
    const temperature = Number.isFinite(parsedTemperature) && parsedTemperature >= 0 && parsedTemperature <= 2 ? parsedTemperature : 0.7;
    try {
        return await withBrowserAiDeadline(externalSignal, timeoutMs, async signal => {
            const { result } = await walkAttempts({
                adapter, task: request.task, url: url.toString(), model: connection.model,
                attempts: adapter.attempts(request.task, connection.model),
                ...(request.task === 'test' ? { cache: null } : {}),
                send: async (attempt: AiBodyRequest['attempt']): Promise<Outcome> => {
                    const parameters: AiBodyRequest = {
                        ...request, model: connection.model, attempt,
                        budget: budgetFor(request.task, request.answerTokens, attempt),
                        temperature,
                        stream: adapter.stream && settings.OPENAI_API_STREAM,
                    };
                    const body = adapter.protocol === 'openai' ? buildCompatibleBody(adapter, parameters) : adapter.buildBody?.(parameters);
                    if (!body) throw new BrowserAiError('Missing provider body adapter.', 'invalid');
                    const init: RequestInit = { method: 'POST', headers, signal, redirect: 'error', credentials: 'omit', referrerPolicy: 'no-referrer' };
                    const response = adapter.protocol === 'openai'
                        ? await sendOpenAICompatibleRequest({ apiUrl: url.toString(), provider: adapter.id, rejectsFormat: (status: number, text: string, knob: string) => adapter.rejectedParameter ? adapter.rejectedParameter(status, text, knob) : Boolean(rejectsCompatibleParameter(status, text, knob)), body, init, fetchImpl: fetch })
                        : await fetch(url.toString(), { ...init, body: JSON.stringify(body) });
                    if (!response.ok) {
                        const raw = redactAiText(await readBoundedText(response, signal, 16_384), apiKey);
                        const outcome = { ok: false, status: response.status, content: null, errorText: `${adapter.label} HTTP ${response.status}: ${raw.slice(0, 500)}`, errorBody: raw };
                        return withErrorHint(adapter, outcome) as Outcome;
                    }
                    const data = adapter.protocol === 'openai' && parameters.stream
                        ? await readCompatibleStream(response, signal)
                        : JSON.parse(await readBoundedText(response, signal)) as AiResponse;
                    let content: string | null;
                    let exhausted: boolean;
                    let truncated: boolean;
                    let blocked: boolean;
                    if (adapter.protocol === 'openai') {
                        const choice = data.choices?.[0];
                        content = compatibleContentText(choice?.message?.content);
                        exhausted = exhaustedByReasoning(choice, data.usage, adapter);
                        truncated = cutOff(choice, adapter);
                        blocked = Boolean(choice?.message?.refusal) || choice?.finish_reason === 'content_filter';
                    } else if (adapter.protocol === 'gemini') {
                        const candidate = data.candidates?.[0];
                        content = candidate?.content?.parts?.filter(part => !part.thought).map(part => part.text ?? '').join('') || null;
                        truncated = candidate?.finishReason === 'MAX_TOKENS';
                        exhausted = truncated && Boolean(data.usageMetadata?.thoughtsTokenCount);
                        blocked = Boolean(data.promptFeedback?.blockReason) || Boolean(candidate?.finishReason && !['STOP', 'MAX_TOKENS'].includes(candidate.finishReason));
                    } else {
                        content = data.content?.filter(part => part.type === 'text').map(part => part.text ?? '').join('') || null;
                        truncated = data.stop_reason === 'max_tokens';
                        exhausted = truncated && !content;
                        blocked = data.stop_reason === 'refusal';
                    }
                    if (blocked) throw new BrowserAiError('The provider returned no usable answer (content policy).', 'invalid', response.status);
                    if (truncated && !exhausted) throw new BrowserAiError('AI output was truncated; shorten the input or choose another model.', 'invalid', response.status);
                    return { ok: true, status: response.status, model: data.model || connection.model, content: exhausted ? null : content, exhausted };
                },
            });
            const outcome = result as Outcome;
            if (!outcome.ok) throw new BrowserAiError(outcome.errorText || 'AI request failed.', 'http', outcome.status);
            if (!outcome.content && request.task !== 'test') throw new BrowserAiError(outcome.exhausted ? 'AI spent its output budget on reasoning.' : 'AI returned empty content.', 'invalid', outcome.status);
            return { ...outcome, content: outcome.content ? redactAiText(outcome.content, apiKey) : null, model: outcome.model ? redactAiText(outcome.model, apiKey) : undefined };
        });
    } catch (error) {
        if (error instanceof BrowserAiError) throw new BrowserAiError(redactAiText(error.message, apiKey), error.kind, error.status);
        throw error;
    }
};

const requireSavedSettings = (): AiSettings => {
    if (!hasWebAiKey()) throw new BrowserAiError('AI API Key is not configured in settings.', 'config');
    return readWebAiSettings();
};

export const generateBrowserTheme = async (lyricsText: string, options: { isPureMusic?: boolean; songTitle?: string } = {}, signal?: AbortSignal): Promise<DualTheme> => {
    const settings = requireSavedSettings();
    const result = await execute(settings, {
        task: 'theme', model: '', systemPrompt: buildThemeSystemPrompt(true),
        sourcePrompt: buildThemeSourcePrompt(lyricsText.slice(0, 2000), options.isPureMusic ?? false, options.songTitle),
        schema: THEME_JSON_SCHEMA, schemaName: THEME_JSON_SCHEMA_NAME,
        geminiSchema: getGeminiResponseSchema(), answerTokens: THEME_MAX_OUTPUT_TOKENS,
    }, signal);
    const text = (result.content || '').trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
    let raw: unknown;
    try { raw = JSON.parse(text) as unknown; } catch { throw new BrowserAiError('Invalid theme JSON returned by AI.', 'invalid'); }
    if (!raw || typeof raw !== 'object' || !('light' in raw) || !('dark' in raw)) throw new BrowserAiError('AI theme must contain light and dark themes.', 'invalid');
    const theme = sanitizeDualTheme(raw);
    const { adapter } = resolveBrowserConnection(settings);
    for (const mode of [theme.light, theme.dark]) {
        mode.provider = adapter.label;
        mode.fontStyle = 'sans';
        mode.animationIntensity = 'normal';
    }
    return theme;
};

export const segmentBrowserLyrics = async (lines: string[], signal?: AbortSignal): Promise<(string[] | null)[]> => {
    const result = await execute(requireSavedSettings(), {
        task: 'segmentation', model: '', systemPrompt: buildSegmentationSystemPrompt(), sourcePrompt: buildSegmentationSourcePrompt(lines),
        schema: SEGMENTATION_JSON_SCHEMA, schemaName: SEGMENTATION_SCHEMA_NAME,
        geminiSchema: SEGMENTATION_GEMINI_SCHEMA, answerTokens: SEGMENTATION_MAX_OUTPUT_TOKENS,
    }, signal);
    return parseSegmentationResponse(result.content, lines).boundaries as (string[] | null)[];
};

/** A real request using unsaved values, with the same execution path as theme and segmentation. */
export const testBrowserAiConnection = async (payload: AiConnectionTestPayload, signal?: AbortSignal): Promise<AiConnectionTestResult> => {
    const started = Date.now();
    const settings = settingsForBrowserForm(payload);
    try {
        const result = await execute(settings, { task: 'test', model: '', sourcePrompt: 'hello', answerTokens: 512 }, signal, 30_000);
        return { ok: true, durationMs: Date.now() - started, status: result.status, model: result.model, text: result.content?.slice(0, 500) || '', ...(result.content ? {} : { emptyReason: result.exhausted ? 'reasoning' : 'empty' }) };
    } catch (error) {
        if (signal?.aborted) throw error;
        return { ok: false, durationMs: Date.now() - started,
            status: error instanceof BrowserAiError ? error.status : undefined,
            errorKind: error instanceof BrowserAiError ? error.kind : 'network',
            error: redactAiText(error instanceof Error ? error.message : 'AI request failed.', webAiKeyOf(settings)).slice(0, 500) };
    }
};
