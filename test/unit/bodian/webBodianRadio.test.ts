// @vitest-environment jsdom
import type { createBodianApi } from 'bodian-music-api';
import type { TFunction } from 'i18next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createBodianReadHandler } from '../../../cloud-functions/api/bodian/[[default]].js';
import { ACCOUNT_COOKIE, sealBodian } from '../../../cloud-functions/_shared/bodianSession.mjs';
import { resolveHomeOnlineSource, resolveHomeTabs, translateHomeTabs } from '@/library/core/home/homeSources';
import { buildOnlineRadioCards } from '@/library/core/home/homeCards';
import { getOnlineMusicProvider } from '@/services/onlineMusic/providerRegistry';
import { registerWebSource } from '@/services/onlineMusic/web/bodian';
import { buildOnlineGridTabs } from '@/library/suites/grid/home/OnlineGridTabs';

const env = { BODIAN_WEB_PREVIEW: 'true', BODIAN_SESSION_SECRET: 'a'.repeat(64) };
const base = 'https://folia.example';
const account = ACCOUNT_COOKIE + '=' + sealBodian({
    session: { uid: '123', token: 'server-only', user: { id: '123', nickname: 'Listener' } },
    deviceId: '1'.repeat(32), exp: Date.now() + 120_000,
}, env.BODIAN_SESSION_SECRET, 'account');
const makeRequest = (path: string, params: unknown, cookies = '') => new Request(base + '/api/bodian/' + path, {
    method: 'POST',
    headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', Cookie: cookies },
    body: JSON.stringify(params),
});
const radioOps = ['recommendations', 'home_module', 'ai_playlist_detail', 'personal_fm'];

afterEach(() => vi.unstubAllGlobals());

describe('Bodian web radio', () => {
    it('allows only fixed read operations with the signed-in session and bounded parameters', async () => {
        const request = vi.fn(async () => ({ ok: true, data: {} }));
        const anonymous = vi.fn(async () => ({ request }));
        const factory = vi.fn(() => ({ request }));
        const handler = createBodianReadHandler(anonymous, async () => factory as unknown as typeof createBodianApi);
        const inputs = [{ uid: '456' }, { moduleId: 1 }, { index: 0 }, { uid: '456' }];
        for (const [i, op] of radioOps.entries()) {
            expect((await handler({ request: makeRequest(op, inputs[i]), env })).status).toBe(401);
        }
        expect(request).not.toHaveBeenCalled();
        for (const [i, op] of radioOps.entries()) {
            expect((await handler({ request: makeRequest(op, inputs[i], account), env })).status).toBe(200);
        }
        expect(request.mock.calls).toEqual([
            ['recommendations', {}], ['home_module', { moduleId: 1 }], ['ai_playlist_detail', { index: 0 }], ['personal_fm', {}],
        ]);
        expect(anonymous).not.toHaveBeenCalled();
        expect((await handler({ request: makeRequest('home_module', { moduleId: 2 }, account), env })).status).toBe(400);
        expect((await handler({ request: makeRequest('ai_playlist_detail', { index: -1 }, account), env })).status).toBe(400);
        expect((await handler({ request: makeRequest('ai_playlist_detail', { index: 101 }, account), env })).status).toBe(400);
        expect((await handler({ request: makeRequest('like_song', { id: '1' }, account), env })).status).toBe(404);
    });

    it('enables the original web tab, fills FM and recommendation cards, and opens a Discover playlist', async () => {
        const song = { id: 42, songName: 'Song', duration: 180 };
        const responses: Record<string, unknown> = {
            personal_fm: { musicList: [song] },
            recommendations: { lists: [{ playLists: [{ id: 6, name: 'Radio mix' }] }] },
            home_module: { songList: [{ id: 0 }] },
            ai_playlist_detail: { title: 'Discover mix', musicList: [song] },
        };
        const api = { request: vi.fn(async (op: string) => ({ ok: true, data: responses[op] })) };
        const handler = createBodianReadHandler(async () => api, async () => (() => api) as unknown as typeof createBodianApi);
        vi.stubGlobal('fetch', (path: string, init: RequestInit) => handler({ env, request: makeRequest(
            path.split('/').at(-1)!, JSON.parse(String(init.body)), account,
        ) }));
        expect(registerWebSource()).toContain('bodian');
        const provider = getOnlineMusicProvider('bodian')!;
        const online = resolveHomeOnlineSource({
            providerId: 'bodian', capabilities: provider.capabilities, fallbackLabel: '波点', platformAvailable: true,
        });
        const tabs = resolveHomeTabs({
            online, visibility: { folia: false, playlist: true, radio: true, albums: false, explore: false, local: false },
            navidromeEnabled: false, localAvailability: { supported: true, reason: null },
        });
        const radioTab = tabs.find(tab => tab.key === 'radio')!;
        expect(radioTab.disabledReason).toBeUndefined();
        const select = vi.fn();
        const t = ((key: string) => key) as TFunction;
        const grid = buildOnlineGridTabs({
            key: 'online', label: '波点', active: true, target: 'playlist', tabs: translateHomeTabs(tabs, t),
        }, 'playlist', select);
        expect(grid.find(tab => tab.id === 'radio')?.disabled).toBe(false);
        grid.find(tab => tab.id === 'radio')?.onClick();
        expect(select).toHaveBeenCalledWith('radio');
        const [fm, recommended] = await Promise.all([
            provider.recommendations!.getPersonalFm!(), provider.recommendations!.getRecommendedCollections!(10),
        ]);
        expect(fm.map(item => item.id)).toEqual(['42']);
        const cards = buildOnlineRadioCards({ recommended, hasPersonalFm: fm.length > 0, supportsDailySongs: false, dailyCoverUrl: '', dailyCount: 0 }, { t });
        expect(cards.map(c => c.type)).toEqual(['radio', 'playlist', 'playlist']);
        const discover = recommended.find(c => c.id === 'discover-0')!;
        const page = await provider.catalog!.getPlaylistTracks!(discover.id, 10, 0, discover);
        expect(page.items.map(item => item.id)).toEqual(['42']);
    });
});
