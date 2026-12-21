import manifest from '../../../shared/modelManifest.json';

// Browser builds load the original, pinned bihua exports only when a style requests pen strokes.
// Model attribution and terms are in build/strokesModels.LICENSE.md.
type WebWeights = { full6: Uint8Array<ArrayBuffer>; own2: Uint8Array<ArrayBuffer> };

const readModel = async (name: string): Promise<Uint8Array<ArrayBuffer> | null> => {
    const model = manifest.models.find(entry => entry.name === name);
    if (!model?.urls) return null;
    // GitHub release redirects do not allow cross-origin reads. The model repository and its mirror do.
    // Try the publisher before the mirror, which may redirect without CORS headers.
    for (const url of [...model.urls].reverse()) {
        if (url.includes('{file}')) continue;
        try {
            const response = await fetch(url, {
                credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'force-cache',
                signal: AbortSignal.timeout(30_000),
            });
            if (!response.ok) continue;
            const buffer = await response.arrayBuffer();
            if (buffer.byteLength !== model.bytes) continue;
            const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
            if (Array.from(hash, byte => byte.toString(16).padStart(2, '0')).join('') === model.sha256) return new Uint8Array(buffer);
        } catch {
            // A blocked mirror or offline browser leaves the normal text renderer available.
        }
    }
    return null;
};

let retryAfter = 0;

/** The GPU worker takes ownership of both buffers. Let the browser cache the responses, never the detached views. */
export const getWebStrokeWeights = async (): Promise<WebWeights | null> => {
    if (Date.now() < retryAfter) return null;
    const [full6, own2] = await Promise.all([readModel('strokes_full6'), readModel('strokes_own2')]);
    if (full6 && own2) return { full6, own2 };
    retryAfter = Date.now() + 5 * 60_000;
    return null;
};
