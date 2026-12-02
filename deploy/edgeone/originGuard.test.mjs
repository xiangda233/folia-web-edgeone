import { test } from 'node:test';
import assert from 'node:assert/strict';
import { allowOrigin, inspectOrigin } from '../../cloud-functions/_shared/originGuard.mjs';
const req = (site, origin, method = 'POST') => new Request('http://internal/api', { method, headers: { ...(site ? { 'sec-fetch-site': site } : {}), ...(origin ? { origin } : {}) } });
test('gateway rewritten same-origin', () => assert.equal(allowOrigin(req('same-origin', 'https://public.example')), true));
test('cross-site and same-site sensitive requests denied', () => {
    for (const site of ['cross-site', 'same-site', 'none']) assert.equal(allowOrigin(req(site, 'http://internal')), false);
});
test('opaque and malformed origins denied', () => {
    for (const origin of ['null', 'garbage']) assert.equal(allowOrigin(req('same-origin', origin)), false);
});
test('same-origin GET without origin', () => assert.equal(allowOrigin(req('same-origin', null, 'GET')), true));
test('missing metadata requires exact origin', () => {
    assert.equal(allowOrigin(req(null, 'http://internal')), true);
    assert.equal(allowOrigin(req(null, 'https://public.example')), false);
    assert.equal(allowOrigin(req(null, null)), false);
});
test('public GET only', () => {
    assert.equal(allowOrigin(req('cross-site', null, 'GET'), true), true);
    assert.equal(allowOrigin(req('cross-site', null), true), false);
});
test('diagnostic never echoes raw origin', () => assert.equal(JSON.stringify(inspectOrigin(req('same-origin', 'https://public.example'))).includes('public.example'), false));
