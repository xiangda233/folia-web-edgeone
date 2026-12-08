// @vitest-environment jsdom
import { generateKeyPairSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createQishuiApi } from 'qishui-music-api';
import { handleQishuiRequest, qishuiParams } from '../../../cloud-functions/api/qishui/[[default]].js';
import { ACCOUNT, createQishuiSessionHandler, seal } from '../../../cloud-functions/_shared/qishuiSession.mjs';
import { registerWebSource } from '@/services/onlineMusic/web/qishui';
import { getOnlineMusicProvider } from '@/services/onlineMusic/providerRegistry';
import { resolveHomeOnlineSource } from '@/library/core/home/homeSources';
import { ONLINE_COLLECTION_FIRST_PAGE_SIZE, ONLINE_COLLECTION_BACKGROUND_PAGE_SIZE } from '@/library/core/collection/resource/onlineCollectionSync.service';
import { track } from './fixtures';

// Exercise the web source, request validation, encrypted session and real SDK together with synthetic upstream data.
const base = 'https://folia.example';
const deviceId = '6'.repeat(19);
const userId = 'opaque-account';
const env = { QISHUI_WEB_PREVIEW: 'true', QISHUI_SESSION_SECRET: '8'.repeat(64) };
const request = (op: string, params: unknown, cookie = '') => new Request(`${base}/api/qishui/${op}`, {
    method: 'POST', headers: { Origin: base, 'Sec-Fetch-Site': 'same-origin', Cookie: cookie }, body: JSON.stringify(params),
});
const playlist = (id: string, type = 0) => ({ base_info: { id, title: `List ${id}`, owner_id: userId, type } });
afterEach(() => vi.unstubAllGlobals());

describe('Qishui web account library', () => {
    it('validates paging and opaque owners while stripping caller account overrides and rejecting writes', async () => {
        expect(qishuiParams('user_playlists', { limit: 2, offset: 3, userId: 'other', uid: 'other' })).toEqual({ limit: 2, offset: 3 });
        expect(qishuiParams('playlist_tracks', { id: '123', ownerId: userId, limit: 100, offset: 50000, token: 'other' }))
            .toEqual({ id: '123', ownerId: userId, limit: 100, offset: 50000 });
        for (const params of [{ id: 'bad' }, { id: '123', ownerId: 'bad owner' }, { id: '123', ownerId: 123 },
            { id: '123', limit: 101 }, { id: '123', offset: -1 }, { id: '123', offset: 50001 }]) {
            expect(qishuiParams('playlist_tracks', params)).toBeNull();
        }
        const run = vi.fn();
        for (const op of ['like_song', 'playlist_add_tracks', 'playlist_remove_tracks']) {
            expect((await handleQishuiRequest({ env, request: request(op, { id: '123' }) }, run)).status).toBe(404);
        }
        expect(run).not.toHaveBeenCalled();
        const session = createQishuiSessionHandler({ createApi: createQishuiApi, createDeviceId: () => deviceId,
            fetchImpl: vi.fn(() => { throw new Error('Anonymous account reads must not reach upstream'); }) });
        for (const op of ['user_playlists', 'recent_played', 'liked_songs']) {
            expect((await handleQishuiRequest({ env, request: request(op, {}) }, session)).result)
                .toMatchObject({ ok: false, error: { code: 'auth-required' } });
        }
    });

    it('enables the playlist tab and reads owned, collected and liked playlists, details, paged songs and history', async () => {
        const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
        const cookie = ACCOUNT + '=' + seal({ deviceId, exp: Date.now() + 60000, session: {
            deviceId, userId, user: { id: userId, nickname: 'Listener', isVip: false }, expiresAt: Date.now() + 7200000,
            ticket: 'fixture-ticket', guardKey: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
            guardCert: 'fixture-cert', guardTsSign: 'fixture-sign', accessCode: 'fixture-access', openId: 'fixture-open',
        } }, env.QISHUI_SESSION_SECRET, 'account');
        const upstream = vi.fn(async (raw: RequestInfo | URL, options?: RequestInit) => {
            const path = new URL(String(raw)).pathname;
            if (path.endsWith('/client/token/get/')) return Response.json({ client_token: 'fixture-client-token' });
            const body = JSON.parse(String(options?.body));
            expect(body.common_params.user_id).toBe(userId);
            if (path.endsWith('/me/playlist/')) return Response.json({ data: { playlists: [playlist('99', 1), playlist('100')], has_more: false } });
            if (path.endsWith('/me/collection/mixed/')) return Response.json({ data: { mixed_collections: [playlist('200')], has_more: false } });
            if (path.endsWith('/playlist/detail/')) {
                expect(body.owner_id).toBe(userId);
                return Response.json({ data: { playlist: playlist(body.playlist_id),
                    media_entities: ['1', '2', '3'].map(id => ({ track_entity: track(id) })), has_more: false } });
            }
            if (path.endsWith('/me/recent-played/')) return Response.json({ data: {
                media: ['1', '2', '3'].map(id => ({ media: { track_entity: track(id) } })), has_more: false,
            } });
            throw new Error('Unexpected Qishui library fixture endpoint');
        });
        const run = createQishuiSessionHandler({ createApi: createQishuiApi, createDeviceId: () => deviceId, fetchImpl: upstream });
        vi.stubGlobal('fetch', async (path: string, init: RequestInit) => {
            expect(init.credentials).toBe('same-origin');
            const answer = await handleQishuiRequest({ env,
                request: request(path.split('/').at(-1)!, JSON.parse(String(init.body)), cookie) }, run);
            return Response.json(answer.result, { status: answer.status });
        });
        expect(registerWebSource()).toContain('qishui');
        const provider = getOnlineMusicProvider('qishui')!;
        expect(resolveHomeOnlineSource({ providerId: 'qishui', capabilities: provider.capabilities,
            fallbackLabel: '汽水', platformAvailable: true }).canUsePlaylists).toBe(true);
        expect(provider.catalog?.getArtistDetail).toBeUndefined();
        expect(provider.mutations?.likeSong).toBeUndefined();
        const first = await provider.library!.getUserPlaylists!('caller-account-is-ignored', 2, 0);
        expect(first).toMatchObject({ items: [{ id: 'recent-played' }, { id: '99', isLiked: true }], nextOffset: 2, hasMore: true });
        const last = await provider.library!.getUserPlaylists!(userId, 2, first.nextOffset);
        expect(last).toMatchObject({ items: [{ id: '100', isOwned: true }, { id: '200', isOwned: false }], hasMore: false });
        const detail = await provider.catalog!.getPlaylistDetail!('100', last.items[0]);
        expect(detail).toMatchObject({ id: '100', name: 'List 100' });
        const songs = await provider.catalog!.getPlaylistTracks!('100', 2, 0, last.items[0]);
        expect(songs).toMatchObject({ items: [{ id: '1' }, { id: '2' }], nextOffset: 2, hasMore: true });
        const tail = await provider.catalog!.getPlaylistTracks!('100', 2, songs.nextOffset, last.items[0]);
        expect(tail).toMatchObject({ items: [{ id: '3' }], hasMore: false });
        const recent = await provider.catalog!.getPlaylistTracks!('recent-played', 2, 1, first.items[0]);
        expect(recent).toMatchObject({ items: [{ id: '2' }, { id: '3' }], hasMore: false });
        expect(await provider.library!.getLikedSongIds!(userId)).toEqual({ ids: ['1', '2', '3'], whole: true });

        // Real collection screens ask for 150/1000 rows; the SDK serves at most 100 per request.
        const previous = upstream.getMockImplementation();
        if (!previous) throw new Error('Missing Qishui upstream fixture');
        const upstreamCursors: number[] = [];
        upstream.mockImplementation(async (raw, options) => {
            if (!new URL(String(raw)).pathname.endsWith('/playlist/detail/')) return previous(raw, options);
            const body = JSON.parse(String(options?.body)) as { cursor: string };
            const cursor = Number(body.cursor);
            upstreamCursors.push(cursor);
            const count = Math.min(100, 205 - cursor);
            return Response.json({ data: { playlist: playlist('100'),
                media_entities: Array.from({ length: count }, (_, i) => ({ track_entity: track(String(cursor + i + 1)) })),
                has_more: cursor + count < 205, next_cursor: String(cursor + count),
            } });
        });
        const initial = await provider.catalog!.getPlaylistTracks!('100', ONLINE_COLLECTION_FIRST_PAGE_SIZE, 0, last.items[0]);
        expect(initial).toMatchObject({ nextOffset: 100, hasMore: true });
        const background = await provider.catalog!.getPlaylistTracks!('100', ONLINE_COLLECTION_BACKGROUND_PAGE_SIZE, initial.nextOffset, last.items[0]);
        expect(background).toMatchObject({ nextOffset: 200, hasMore: true });
        const final = await provider.catalog!.getPlaylistTracks!('100', ONLINE_COLLECTION_BACKGROUND_PAGE_SIZE, background.nextOffset, last.items[0]);
        expect(final).toMatchObject({ nextOffset: 205, hasMore: false });
        expect([...initial.items, ...background.items, ...final.items].map(song => song.id))
            .toEqual(Array.from({ length: 205 }, (_, i) => String(i + 1)));
        expect(upstreamCursors).toEqual([0, 0, 100, 0, 100, 200]);
        const history = await provider.catalog!.getPlaylistTracks!('recent-played', ONLINE_COLLECTION_FIRST_PAGE_SIZE, 0, first.items[0]);
        expect(history.items.map(song => song.id)).toEqual(['1', '2', '3']);
        const allLists = await provider.library!.getUserPlaylists!(userId, ONLINE_COLLECTION_FIRST_PAGE_SIZE, 0);
        expect(allLists.items.map(list => list.id)).toEqual(['recent-played', '99', '100', '200']);
    });
});
