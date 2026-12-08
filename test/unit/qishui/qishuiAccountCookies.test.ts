import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ACCOUNT, MAX_ACCOUNT_TOKEN, accountCookiesFor, clearAccountCookies, readAccountToken } from '../../../cloud-functions/_shared/qishuiAccountCookies.mjs';
import { open, seal } from '../../../cloud-functions/_shared/qishuiSession.mjs';

// Exercise cookie boundaries and authenticate the reassembled ciphertext before restoring an account.
const secret = '8'.repeat(64);
const deviceId = '6'.repeat(19);
const now = Date.now();
const request = (pairs: string[]) => new Request('https://local.example', { headers: { cookie: pairs.join('; ') } });
const pairsOf = (cookies: string[]) => cookies.filter(c => !c.includes('Max-Age=0')).map(c => c.split(';')[0]);
const cookiesFor = (token: string) => {
    const cookies = accountCookiesFor(token, 600);
    if (!cookies) throw new Error('Expected account fixture to fit the storage limit');
    return cookies;
};

describe('Qishui account cookies', () => {
    it.each([1, 3650, 3651, 7000, 7001, MAX_ACCOUNT_TOKEN])('round trips %i ciphertext characters within each cookie limit', length => {
        const token = randomBytes(length).toString('base64url').slice(0, length);
        const cookies = cookiesFor(token);
        for (const cookie of cookies) {
            expect(Buffer.byteLength(cookie)).toBeLessThan(4096);
            expect(cookie).toContain('; Path=/; Secure; HttpOnly; SameSite=Strict;');
        }
        expect(readAccountToken(request(pairsOf(cookies)))).toBe(token);
    });

    it('rejects oversized writes and malformed or incomplete chunk sets', () => {
        expect(accountCookiesFor('x'.repeat(MAX_ACCOUNT_TOKEN + 1), 600)).toBeNull();
        const chunks = pairsOf(cookiesFor('x'.repeat(8000)));
        expect(readAccountToken(request(chunks.slice(0, 2)))).toBeNull();
        expect(readAccountToken(request([chunks[0], chunks[1].slice(0, -1), chunks[2]]))).toBeNull();
        expect(readAccountToken(request([chunks[0], chunks[1], chunks[2] + '.']))).toBeNull();
        expect(readAccountToken(request([`${ACCOUNT}=v2.4.${'x'.repeat(3500)}`]))).toBeNull();
        expect(readAccountToken(request([`${ACCOUNT}=${'x'.repeat(3651)}`]))).toBeNull();
    });

    it('authenticates all chunks together and retains expiry and purpose checks', () => {
        const payload = { deviceId, exp: now + 1000, private: 'x'.repeat(5000) };
        const first = pairsOf(cookiesFor(seal(payload, secret, 'account')));
        const second = pairsOf(cookiesFor(seal(payload, secret, 'account')));
        const token = readAccountToken(request(first));
        expect(open(token, secret, 'account', now)).toEqual(payload);
        expect(open(token, secret, 'account', now + 1000)).toBeNull();
        expect(open(token, secret, 'qr', now)).toBeNull();
        const mixed = readAccountToken(request([first[0], ...second.slice(1)]));
        expect(open(mixed, secret, 'account', now)).toBeNull();
    });

    it('cleans up stale chunks when an account shrinks or logs out, preserving unrelated cookies', () => {
        const jar = new Map<string, string>([['other-provider', 'unchanged']]);
        const apply = (cookies: string[]) => {
            for (const cookie of cookies) {
                const pair = cookie.split(';')[0];
                const split = pair.indexOf('=');
                if (cookie.includes('Max-Age=0')) jar.delete(pair.slice(0, split));
                else jar.set(pair.slice(0, split), pair.slice(split + 1));
            }
        };
        apply(cookiesFor('x'.repeat(8000)));
        expect(jar.size).toBe(4);
        apply(cookiesFor('short'));
        expect(jar.size).toBe(2);
        expect(readAccountToken(request([...jar].map(([name, value]) => `${name}=${value}`)))).toBe('short');
        apply(cookiesFor('x'.repeat(8000)));
        apply(clearAccountCookies());
        expect([...jar]).toEqual([['other-provider', 'unchanged']]);
    });
});
