import express from 'express';
import { isAccountId } from 'qishui-music-api';
import { allowOrigin } from '../../_shared/originGuard.mjs';
import { createQishuiSessionHandler } from '../../_shared/qishuiSession.mjs';

// Only read, media authorization and scanner operations. The SDK refuses encrypted playback sources.
const paths = new Set(['search','song_detail','lyrics','audio','login_status','login_qr_key','login_qr_check','login_qr_cancel','logout',
    'user_playlists','playlist_detail','playlist_tracks','liked_songs','recent_played']);
const qualities = new Set(['standard','high','lossless','hires']);
export function qishuiParams(op, input) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
    if (op === 'search') {
        const { query, limit = 25, offset = 0 } = input;
        return typeof query === 'string' && query.trim() && query.length <= 120
            && Number.isInteger(limit) && limit >= 1 && limit <= 100
            && Number.isInteger(offset) && offset >= 0 && offset <= 1000 ? { query:query.trim(),limit,offset } : null;
    }
    if (['user_playlists', 'playlist_detail', 'playlist_tracks', 'recent_played'].includes(op)) {
        const { limit = 25, offset = 0, id, ownerId = '' } = input;
        if (!Number.isInteger(limit) || limit < 1 || limit > 100
            || !Number.isInteger(offset) || offset < 0 || offset > 50000) return null;
        if (op === 'user_playlists' || op === 'recent_played') return { limit, offset };
        return typeof id === 'string' && /^\d{1,30}$/.test(id) && (ownerId === '' || isAccountId(ownerId))
            ? { id, ownerId, limit, offset } : null;
    }
    if (['audio','lyrics','song_detail'].includes(op)) {
        const {id,quality='standard'} = input;
        if (typeof id !== 'string' || !/^\d{1,30}$/.test(id)) return null;
        return op === 'audio' ? qualities.has(quality) ? { id,quality } : null : {id};
    }
    if (['login_qr_check','login_qr_cancel'].includes(op)) return typeof input.key === 'string' && /^[a-f0-9-]{36}$/.test(input.key) ? {key:input.key} : null;
    return {};
}
const respond = (result, status, cookies = []) => ({ result, status, cookies });
const deny = (status,code,message) => respond({ok:false,error:{code,message}},status);
let pending;
const load = () => pending ??= import('qishui-music-api').then(({createQishuiApi,createQishuiDeviceId}) => createQishuiSessionHandler({createApi:createQishuiApi,createDeviceId:createQishuiDeviceId})).catch(error=>{pending=undefined;throw error;});
export async function handleQishuiRequest({request,env}, run) {
    const url = new URL(request.url);
    const prefix = '/api/qishui/';
    if ((env?.QISHUI_WEB_PREVIEW ?? process.env.QISHUI_WEB_PREVIEW) !== 'true' || !url.pathname.startsWith(prefix)) return deny(404,'unavailable','Qishui web preview is disabled');
    const op = url.pathname.slice(prefix.length);
    if(!paths.has(op)) return deny(404,'unsupported','Unknown operation');
    if(request.method!=='POST') return deny(405,'unsupported','Use POST');
    if(!allowOrigin(request)) return deny(403,'unsupported','Forbidden origin');
    let params;
    try { const text = await request.text(); if(text.length>4096)return deny(413,'invalid-response','Request too large'); params = qishuiParams(op,JSON.parse(text)); } catch { /* fixed error below */ }
    if(!params)return deny(400,'invalid-response','Invalid parameters');
    try {
        const {result,cookies} = await (run ?? await load())(op,params,request,env?.QISHUI_SESSION_SECRET ?? process.env.QISHUI_SESSION_SECRET);
        return respond(result,200,cookies);
    } catch { return deny(502,'network','Qishui request failed'); }
}

// Use the framework entry so Node writes Set-Cookie as an array, without the handler gateway's header flattening.
/** @param {{ env?: Record<string, string | undefined>, run?: ReturnType<typeof createQishuiSessionHandler> }} [options] */
export function createQishuiApp({ env = process.env, run } = {}) {
    const app = express();
    app.disable('x-powered-by');
    app.use(express.raw({ type: () => true, limit: 4096 }));
    app.use(async (req, res, next) => {
        try {
            const url = new URL(req.originalUrl, `${req.protocol}://${req.get('host') ?? 'localhost'}`);
            // Framework deployments may strip the file-system mount prefix from req.url.
            if (/^\/[^/]+$/.test(url.pathname)) url.pathname = '/api/qishui' + url.pathname;
            const headers = new Headers();
            for (const [name, value] of Object.entries(req.headers)) {
                if (Array.isArray(value)) value.forEach(item => headers.append(name, item));
                else if (value !== undefined) headers.set(name, value);
            }
            const request = new Request(url, { method: req.method, headers,
                ...(!['GET', 'HEAD'].includes(req.method) && req.body?.length ? { body: req.body } : {}) });
            const { result, status, cookies } = await handleQishuiRequest({ request, env }, run);
            res.setHeader('Cache-Control', 'no-store');
            res.setHeader('X-Content-Type-Options', 'nosniff');
            if (cookies.length) res.setHeader('Set-Cookie', cookies);
            res.status(status).json(result);
        } catch (error) { next(error); }
    });
    app.use((error, _req, res, _next) => {
        const tooLarge = error?.type === 'entity.too.large';
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.status(tooLarge ? 413 : 502).json({ ok: false, error: {
            code: tooLarge ? 'invalid-response' : 'network',
            message: tooLarge ? 'Request too large' : 'Qishui request failed',
        } });
    });
    return app;
}

const app = createQishuiApp();
export default app;
