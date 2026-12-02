// Catch-all routing diagnostic; never return query parameters or credentials.
export function onRequestGet({ request }) {
    const path = new URL(request.url).pathname;
    return Response.json({
        status: 'ok',
        route: 'catch-all',
        path,
        node: process.version,
        stage: 'edgeone-baseline-v1',
    }, { headers: { 'Cache-Control': 'no-store' } });
}
