import shared from '../../electron/modSystem/foliumShared.json' with { type: 'json' };

// Same-origin access to the official market's public ZIP and README files, which do not expose CORS.
const PACKAGE_LIMIT = 96 * 1024 * 1024;
const README_LIMIT = 256 * 1024;
const RESOURCE_PATH = /^\/(?:downloads\/[a-z0-9][a-z0-9.-]{0,190}\.zip|readmes\/[a-z0-9][a-z0-9.-]{0,190}\.md)$/;

// Bridge platform request signals through our own native controller, including wrappers with no signal.
const upstreamCancellation = incoming => {
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (incoming?.aborted) abort();
    else incoming?.addEventListener?.('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(new Error('market-timeout')), 25000);
    timer.unref?.();
    return {
        signal: controller.signal,
        abort,
        release() {
            clearTimeout(timer);
            incoming?.removeEventListener?.('abort', abort);
        },
    };
};

const boundedBody = (body, limit, cancellation) => {
    const reader = body.getReader();
    let received = 0;
    return new ReadableStream({
        async pull(controller) {
            try {
                const { done, value } = await reader.read();
                if (done) { cancellation.release(); controller.close(); return; }
                received += value.byteLength;
                if (received > limit) {
                    cancellation.release();
                    await reader.cancel();
                    controller.error(new Error('market-too-large'));
                    return;
                }
                controller.enqueue(value);
            } catch (error) { cancellation.release(); controller.error(error); }
        },
        cancel(reason) {
            cancellation.abort();
            cancellation.release();
            return reader.cancel(reason);
        },
    });
};

export const createModMarketRelay = ({ fetchImpl = fetch } = {}) => async request => {
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Folia-Market-Relay': '2' };
    const fail = (status, error) => Response.json({ error }, { status, headers: { ...headers, 'X-Folia-Market-Error': error } });
    if (request.method !== 'GET') return fail(405, 'market-method');
    const url = new URL(request.url);
    const path = url.searchParams.get('path');
    if (url.searchParams.getAll('path').length !== 1 || [...url.searchParams.keys()].some(key => key !== 'path')
        || !path || !RESOURCE_PATH.test(path) || path.includes('..')) return fail(400, 'market-resource');
    const packageFile = path.startsWith('/downloads/');
    const limit = packageFile ? PACKAGE_LIMIT : README_LIMIT;
    const cancellation = upstreamCancellation(request.signal);
    try {
        const response = await fetchImpl(new URL(path, shared.market.origin).href, {
            method: 'GET', credentials: 'omit', redirect: 'error', signal: cancellation.signal,
            headers: { Accept: packageFile ? 'application/zip' : 'text/markdown, text/plain' },
        });
        const rejectResponse = async (status, error) => {
            cancellation.release();
            await response.body?.cancel().catch(() => {});
            return fail(status, error);
        };
        if (!response.ok) return await rejectResponse(response.status === 404 ? 404 : 502, 'market-upstream');
        if (!response.body || Number(response.headers.get('content-length')) > limit) return await rejectResponse(502, 'market-too-large');
        const type = (response.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
        const allowed = packageFile ? ['application/zip', 'application/octet-stream', 'application/x-zip-compressed'] : ['text/markdown', 'text/plain', 'text/x-markdown'];
        if (!allowed.includes(type)) return await rejectResponse(502, 'market-content-type');
        return new Response(boundedBody(response.body, limit, cancellation), { headers: {
            ...headers,
            'Cache-Control': 'public, max-age=300, must-revalidate', 'X-Content-Type-Options': 'nosniff',
            'Content-Type': packageFile ? 'application/zip' : 'text/plain; charset=utf-8',
        } });
    } catch (error) {
        cancellation.release();
        console.warn('[WebMods] Official market relay failed', error);
        const reason = cancellation.signal.aborted ? (cancellation.signal.reason?.message === 'market-timeout' ? 'market-timeout' : 'market-cancelled') : 'market-upstream-network';
        return fail(reason === 'market-timeout' ? 504 : 502, reason);
    }
};
