// Fetch Metadata is browser-controlled; the gateway's internal URL may differ from the public origin.
// Never trust arbitrary forwarded Host/Origin headers as an allowlist.
export function inspectOrigin(request) {
    const url = new URL(request.url);
    const origin = request.headers.get('origin');
    const site = request.headers.get('sec-fetch-site');
    const metadata = ['same-origin', 'same-site', 'cross-site', 'none'].includes(site) ? site : 'missing-or-invalid';
    const originMatches = origin !== null && origin === url.origin;
    let validHttpsOrigin = false;
    if (origin) {
        try {
            const parsed = new URL(origin);
            validHttpsOrigin = parsed.protocol === 'https:' && parsed.origin === origin;
        } catch { /* Invalid origin. */ }
    }
    // Browser same-origin metadata survives gateway rewriting. Reject opaque origins and explicitly
    // cross-site/same-site requests, even when a gateway makes the URL appear to match.
    const sameOrigin = metadata === 'same-origin'
        ? (!origin || validHttpsOrigin || originMatches)
        : metadata === 'missing-or-invalid' && originMatches;
    return { metadata, originPresent: origin !== null, originMatches, validHttpsOrigin, sameOrigin };
}

export function allowOrigin(request, publicRead = false) {
    if (publicRead && request.method === 'GET') return true;
    return inspectOrigin(request).sameOrigin;
}
