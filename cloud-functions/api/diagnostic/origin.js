import { inspectOrigin } from '../../_shared/originGuard.mjs';

// Only return booleans and fixed enum values, never raw headers, URLs or credentials.
export function onRequest({ request }) {
    const result = inspectOrigin(request);
    return Response.json({ stage: 'edgeone-origin-v2', ...result }, { headers: { 'Cache-Control': 'no-store' } });
}
