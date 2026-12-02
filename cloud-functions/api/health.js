// Basic Node.js runtime and deployment marker for EdgeOne.
export function onRequestGet() {
    return Response.json({
        status: 'ok',
        service: 'Folia API',
        node: process.version,
        stage: 'edgeone-baseline-v1',
    }, { headers: { 'Cache-Control': 'no-store' } });
}
