import { BrowserAiError } from './browserConnection';

// Only providers whose official adapter enables streaming use SSE. Gemini and Anthropic retain
// their native non-streaming response formats and their original hidden streaming switch.
type TextContent = string | { type?: string; text?: string }[];

export const compatibleContentText = (content: TextContent | undefined): string | null => {
    if (typeof content === 'string') return content || null;
    return Array.isArray(content) ? content.filter(part => part.type === 'text').map(part => part.text ?? '').join('') || null : null;
};

export type AiResponse = {
    model?: string;
    error?: { message?: string } | string;
    choices?: { message?: { content?: TextContent; reasoning_content?: string; refusal?: string }; delta?: { content?: string; reasoning_content?: string; refusal?: string }; finish_reason?: string }[];
    usage?: { completion_tokens_details?: { reasoning_tokens?: number } };
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
    usageMetadata?: { thoughtsTokenCount?: number };
    promptFeedback?: { blockReason?: string };
    content?: { type?: string; text?: string }[];
    stop_reason?: string;
};

export const readBoundedText = async (response: Response, signal: AbortSignal, limit = 2_000_000): Promise<string> => {
    if (!response.body) return '';
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = '';
    let bytes = 0;
    const cancel = () => { void reader.cancel().catch(() => undefined); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
        for (;;) {
            signal.throwIfAborted();
            const { value, done } = await reader.read();
            signal.throwIfAborted();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > limit) throw new RangeError('AI response too large');
            text += decoder.decode(value, { stream: true });
        }
        return text + decoder.decode();
    } finally {
        signal.removeEventListener('abort', cancel);
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
    }
};

/** Assemble a bounded Chat Completions SSE stream without exposing partial JSON to consumers. */
export const readCompatibleStream = async (response: Response, signal: AbortSignal): Promise<AiResponse> => {
    if (!response.headers.get('content-type')?.includes('text/event-stream')) {
        return JSON.parse(await readBoundedText(response, signal)) as AiResponse;
    }
    if (!response.body) throw new SyntaxError('Missing AI stream');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let content = '';
    let reasoning = '';
    let refusal = '';
    let finishReason: string | undefined;
    let usage: AiResponse['usage'];
    let model: string | undefined;
    let bytes = 0;
    const state = { ended: false };
    const event = (frame: string) => {
        if (state.ended) return;
        const data = frame.split('\n').filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n').trim();
        if (!data) return;
        if (data === '[DONE]') { state.ended = true; return; }
        const parsed = JSON.parse(data) as AiResponse;
        if (parsed.error) throw new BrowserAiError('AI stream error: ' + JSON.stringify(parsed.error), 'http');
        const choice = parsed.choices?.[0];
        content += choice?.delta?.content ?? '';
        reasoning += choice?.delta?.reasoning_content ?? '';
        refusal += choice?.delta?.refusal ?? '';
        finishReason = choice?.finish_reason || finishReason;
        usage = parsed.usage ?? usage;
        model = parsed.model ?? model;
    };
    const cancel = () => { void reader.cancel().catch(() => undefined); };
    signal.addEventListener('abort', cancel, { once: true });
    try {
        for (;;) {
            signal.throwIfAborted();
            const { value, done } = await reader.read();
            signal.throwIfAborted();
            if (done) break;
            bytes += value.byteLength;
            if (bytes > 2_000_000) throw new RangeError('AI stream too large');
            buffer = (buffer + decoder.decode(value, { stream: true })).replace(/\r\n/g, '\n');
            let boundary: number;
            while ((boundary = buffer.indexOf('\n\n')) >= 0) {
                event(buffer.slice(0, boundary));
                buffer = buffer.slice(boundary + 2);
            }
            if (state.ended) break;
        }
        buffer += decoder.decode();
        if (buffer.trim()) event(buffer);
        if (!state.ended && !finishReason) throw new SyntaxError('Incomplete AI stream');
        return { model, usage, choices: [{ finish_reason: finishReason, message: { content, reasoning_content: reasoning, refusal } }] };
    } finally {
        signal.removeEventListener('abort', cancel);
        await reader.cancel().catch(() => undefined);
        reader.releaseLock();
    }
};
