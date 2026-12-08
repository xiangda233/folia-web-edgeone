import { describe, expect, it, vi } from 'vitest';
import type * as QishuiSdk from 'qishui-music-api';
import { webSourceIds } from '../../../dev/sources/webSourcePlugin.mjs';
import { handleBodianRequest as bodian } from '../../../cloud-functions/api/bodian/[[default]].js';
import { handleQishuiRequest as qishui } from '../../../cloud-functions/api/qishui/[[default]].js';
import { ACCOUNT_COOKIE as BODIAN, sealBodian } from '../../../cloud-functions/_shared/bodianSession.mjs';
import { ACCOUNT as QISHUI, seal } from '../../../cloud-functions/_shared/qishuiSession.mjs';

// The real SDK checks the stored account remotely. Use a fixture response at that boundary.
vi.mock('qishui-music-api', async importOriginal => ({
    ...await importOriginal<typeof QishuiSdk>(),
    createQishuiDeviceId: () => '3'.repeat(19),
    createQishuiApi: ({ sessions }: { sessions: { get: () => { user: unknown } | null } }) => ({
        request: async () => ({ ok: true, data: sessions.get()?.user ?? null }),
    }),
}));

const env = {
    BODIAN_WEB_PREVIEW: 'true', BODIAN_SESSION_SECRET: 'a'.repeat(64),
    QISHUI_WEB_PREVIEW: 'true', QISHUI_SESSION_SECRET: 'b'.repeat(64),
};

describe('Bodian and Qishui in one EdgeOne site', () => {
    it.each([[false, false], [true, false], [false, true], [true, true]])(
        'independently gates Bodian=%s and Qishui=%s',
        (bodianPreview, qishuiPreview) => {
            const ids = webSourceIds({ bundled: undefined, bodianPreview, qishuiPreview });
            expect(ids).toEqual(expect.arrayContaining(['netease', 'qq', 'kugou']));
            expect(ids.includes('bodian')).toBe(bodianPreview);
            expect(ids.includes('qishui')).toBe(qishuiPreview);
        },
    );

    it('restores two accounts on one host and signs out only the selected platform', async () => {
        const base = 'https://combined.example';
        const exp = Date.now() + 60000;
        const bd = BODIAN + '=' + sealBodian({ deviceId: '1'.repeat(32), exp,
            session: { uid: '1', token: 'private-bodian', user: { id: '1', nickname: 'Bodian' } },
        }, env.BODIAN_SESSION_SECRET, 'account');
        const deviceId = '2'.repeat(19);
        const qs = QISHUI + '=' + seal({ deviceId, exp, session: { userId: '2', deviceId, expiresAt: exp,
            ticket: 'private-ticket', guardKey: 'private-key', user: { id: '2', nickname: 'Qishui' },
        } }, env.QISHUI_SESSION_SECRET, 'account');
        const both = bd + '; ' + qs;
        const request = (provider: string, operation: string, cookie = both) => new Request(
            base + '/api/' + provider + '/' + operation,
            { method: 'POST', headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', Cookie: cookie }, body: '{}' },
        );
        const read = async () => Promise.all([
            (await bodian({ env, request: request('bodian', 'login_status') })).json(),
            (await qishui({ env, request: request('qishui', 'login_status') })).result,
        ]);
        expect(await read()).toMatchObject([{ ok: true, data: { id: '1' } }, { ok: true, data: { id: '2' } }]);
        const bOut = await bodian({ env, request: request('bodian', 'logout') });
        const qOut = await qishui({ env, request: request('qishui', 'logout') });
        expect(bOut.headers.getSetCookie()).not.toHaveLength(0);
        expect(qOut.cookies).not.toHaveLength(0);
        expect(bOut.headers.getSetCookie().every(c => c.startsWith('__Host-folia-bodian'))).toBe(true);
        expect(qOut.cookies.every(c => c.startsWith('__Host-folia-qishui'))).toBe(true);
        expect(await (await bodian({ env, request: request('bodian', 'login_status', qs) })).json()).toMatchObject({ ok: true, data: null });
        expect((await qishui({ env, request: request('qishui', 'login_status', bd) })).result).toMatchObject({ ok: true, data: null });
    });
});
