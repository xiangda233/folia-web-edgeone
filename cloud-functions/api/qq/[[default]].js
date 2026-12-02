import { allowOrigin } from '../../_shared/originGuard.mjs';
import handleRequest from '@yakult-green-tea/qq-music-api/serverless';

// EdgeOne adapter for the original sealed-session QQ Serverless handler.
export async function onRequest(context) {
    const request = context.request;
    const url = new URL(request.url);
    const headers = { 'Cache-Control': 'private, no-store' };
    const publicRead = request.method === 'GET'
        && /^\/api\/qq\/getSongInfo\/[a-zA-Z0-9]+$/.test(url.pathname)
        && !url.search && !request.headers.has('x-qq-session') && !request.headers.has('authorization')
        && !request.headers.has('cookie');
    if (!allowOrigin(request, publicRead)) {
        return Response.json({ error: 'Forbidden origin' }, { status: 403, headers });
    }
    if (!url.pathname.startsWith('/api/qq/')) {
        return Response.json({ error: 'Not found' }, { status: 404, headers });
    }
    try {
        url.pathname = url.pathname.slice('/api/qq'.length);
        const response = await handleRequest(new Request(url, request), {
            QQ_SESSION_SECRET: context.env?.QQ_SESSION_SECRET ?? process.env.QQ_SESSION_SECRET,
            QQ_SESSION_SECRET_PREVIOUS: context.env?.QQ_SESSION_SECRET_PREVIOUS ?? process.env.QQ_SESSION_SECRET_PREVIOUS,
        });
        const out = new Headers(response.headers);
        out.set('Cache-Control', 'private, no-store');
        out.delete('Set-Cookie');
        out.delete('Access-Control-Allow-Origin');
        out.delete('Access-Control-Allow-Credentials');
        return new Response(response.body, { status: response.status, headers: out });
    } catch {
        return Response.json({ error: 'QQ API request failed' }, { status: 502, headers });
    }
}
