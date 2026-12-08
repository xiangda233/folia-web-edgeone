import source from 'virtual:folia-source/qishui';
import { connectQishuiTransport, createQishuiSource } from '../../../../sources/qishui/core';
import { registerFoliumWebSource } from './foliumWebSource';

const enabled = ['search@1', 'songs@1', 'playback.audio@1', 'lyrics@1', 'auth@1', 'library@1', 'catalog@1'] as const;
const qrImages = new Map<string, string>();

// The host sends the real image with start; only the short pending key is persisted by the server.
export const registerWebSource = () => registerFoliumWebSource({
    package: {
        ...source, manifest: {
            ...source.manifest, sources: source.manifest.sources.map(entry => ({ ...entry, requires: [...enabled] })),
        },
    },
    create: env => {
        connectQishuiTransport({
            error: (code, message, details) => env.error(code, message, details),
            async call<T>(name: string, ...args: unknown[]): Promise<T> {
                const [operation, params] = args;
                if (name !== 'request' || typeof operation !== 'string') throw new Error('Unsupported Qishui request');
                if (operation === 'login_qr_create') {
                    const key = (params as { key?: string } | undefined)?.key ?? '';
                    const imageUrl = qrImages.get(key);
                    return (imageUrl ? { ok: true, data: { imageUrl } } : { ok: false, error: { code: 'unavailable', message: 'Qishui QR code expired' } }) as T;
                }
                // Match the SDK's 100-row cap for larger UI pages; readers continue at the returned nextOffset.
                const page = params as { limit?: unknown } | undefined;
                const requestParams = ['user_playlists', 'playlist_tracks', 'recent_played'].includes(operation)
                    && typeof page?.limit === 'number' && Number.isSafeInteger(page.limit) && page.limit > 0
                    ? { ...(params as Record<string, unknown>), limit: Math.min(page.limit, 100) } : params;
                const response = await fetch('/api/qishui/' + encodeURIComponent(operation), {
                    method: 'POST', credentials: 'same-origin',
                    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(requestParams),
                    signal: AbortSignal.timeout(26000),
                });
                const answer = await response.json() as { ok?: boolean; data?: Record<string, unknown> } | null;
                if (operation === 'login_qr_key' && answer?.ok) {
                    qrImages.clear();
                    if (typeof answer.data?.key === 'string' && typeof answer.data.imageUrl === 'string') {
                        qrImages.set(answer.data.key, answer.data.imageUrl);
                    }
                }
                if (operation === 'logout' || operation === 'login_qr_cancel' || answer?.data?.state === 'confirmed') qrImages.clear();
                return answer as T;
            },
        });
        const original = createQishuiSource(env);
        const search = original.capabilities['search@1'];
        const catalog = original.capabilities['catalog@1'];
        return {
            ...original,
            capabilities: {
                ...Object.fromEntries(enabled.map(name => [name, original.capabilities[name]])),
                // Public search remains song-only; the account library supplies its own playlist readers.
                'search@1': search && { access: 'anonymous', searchSongs: search.searchSongs.bind(search) },
                'catalog@1': catalog && {
                    getPlaylistDetail: catalog.getPlaylistDetail?.bind(catalog),
                    getPlaylistTracks: catalog.getPlaylistTracks?.bind(catalog),
                },
            },
        };
    },
});
