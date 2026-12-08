import source from 'virtual:folia-source/bodian';
import { connectBodianTransport, createBodianSource } from '../../../../sources/bodian/core';
import { registerFoliumWebSource } from './foliumWebSource';

// The browser uses a same-origin Cloud Function rather than Electron's main-process RPC.
const capabilities = ['search@1', 'songs@1', 'playback.audio@1', 'lyrics@1', 'covers@1', 'auth@1', 'library@1', 'catalog@1', 'recommendations@1'] as const;

function absoluteBodianCovers(value: unknown, depth = 0): unknown {
    if (!value || depth > 12) return value;
    if (typeof value === 'string') return /^\/api\/bodian\/cover\?k=[\w.-]+$/.test(value)
        ? new URL(value, location.origin).href : value;
    if (Array.isArray(value)) return value.map((item: unknown) => absoluteBodianCovers(item, depth + 1));
    if (typeof value === 'object') return Object.fromEntries(Object.entries(value).map(
        ([key, item]) => [key, absoluteBodianCovers(item, depth + 1)],
    ));
    return value;
}

export const registerWebSource = () => registerFoliumWebSource({
    package: {
        ...source,
        manifest: {
            ...source.manifest,
            sources: source.manifest.sources.map(entry => ({ ...entry, requires: [...capabilities] })),
        },
    },
    create: env => {
        connectBodianTransport({
            error: (code, message, details) => env.error(code, message, details),
            async call<T>(name: string, ...args: unknown[]): Promise<T> {
                const [operation, params] = args;
                if (name !== 'request' || typeof operation !== 'string') throw new Error('Unsupported Bodian request');
                const response = await fetch('/api/bodian/' + encodeURIComponent(operation), {
                    method: 'POST',
                    credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(params),
                    signal: AbortSignal.timeout(20000),
                });
                const answer = await response.json() as { ok?: boolean; data?: Record<string, unknown> } | null;
                if (operation === 'audio' && answer?.ok && typeof answer.data?.url === 'string') {
                    const url = new URL(answer.data.url, location.origin);
                    if (url.origin !== location.origin || !['/api/bodian-media', '/api/bodian/media'].includes(url.pathname)) throw new Error('Bodian audio relay is not same-origin');
                    answer.data.url = url.href;
                }
                return (answer?.ok && operation !== 'lyrics' && operation !== 'audio'
                    ? { ...answer, data: absoluteBodianCovers(answer.data) } : answer) as T;
            },
        });
        const original = createBodianSource(env);
        const search = original.capabilities['search@1'];
        return {
            ...original,
            capabilities: {
                ...Object.fromEntries(capabilities.map(name => [name, original.capabilities[name]])),
                'search@1': search && { ...search, access: 'anonymous' },
            },
        };
    },
});
