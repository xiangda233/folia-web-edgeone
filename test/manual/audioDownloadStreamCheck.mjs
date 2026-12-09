import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { rolldown } from 'rolldown';
import { chromium } from '@playwright/test';
import { parseBuffer } from 'music-metadata';

// Runs the real download entry and worker in Chromium, with synthetic source/metadata and slow HTTP.
const root = fileURLToPath(new URL('../../', import.meta.url));
const out = path.join(root, 'test-results/audio-download-stream');
await mkdir(out, { recursive: true });
const cover = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aAZkAAAAASUVORK5CYII=';
const harness = `import {downloadOnlineSongAudio} from '${path.join(root, 'src/services/onlineMusic/downloadAudio.ts').replaceAll('\\', '/')}';
await navigator.serviceWorker.register('/sw.js');
await navigator.serviceWorker.ready;
document.querySelector('button').disabled = false;
document.querySelector('button').onclick = async () => {
  window.outcome = 'pending';
  try { window.outcome = await downloadOnlineSongAudio({id:'42',name:'群青',sourceRef:{kind:'online',providerId:'netease',mediaId:'42'}}, 'hires'); }
  catch (error) { window.outcome = {error:String(error)}; }
};`;
const bundle = await rolldown({
    input: 'virtual:audio-download-check',
    plugins: [{
        name: 'audio-download-fixture',
        resolveId(id, importer) {
            if (id === 'virtual:audio-download-check') return '\0harness';
            if (importer?.endsWith('/downloadAudio.ts') || importer?.endsWith('\\downloadAudio.ts')) {
                if (id === './omni') return '\0omni';
                if (id === '../../utils/appPlaybackHelpers') return '\0playable';
                if (id === './audioDownload/downloadMetadata') return '\0metadata';
            }
        },
        load(id) {
            if (id === '\0harness') return harness;
            if (id === '\0playable') return 'export const toPlayableAudioUrl = url => url;';
            if (id === '\0omni') return `export const omni = {getAudioSource:async()=>({url:location.origin+'/fixture'+location.search}),isPreviewAudioSource:()=>false};`;
            if (id === '\0metadata') return `export const loadAudioDownloadMetadata=async()=>({title:'群青',artist:'测试歌手',album:'测试专辑',lyrics:'[00:00.00]你好世界',cover:{mimeType:'image/png',data:Uint8Array.from(atob('${cover}'),c=>c.charCodeAt(0)).buffer}});`;
        },
    }],
});
await bundle.write({ dir: out, format: 'es', entryFileNames: 'harness.js' });
await bundle.close();
const fixturePaths = {};
for (const ext of ['mp3', 'flac']) {
    const target = path.join(out, `source.${ext}`);
    const encoding = ext === 'flac' ? ['-ar', '192000', '-sample_fmt', 's32', '-bits_per_raw_sample', '24'] : ['-ar', '44100', '-b:a', '128k'];
    execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=3', ...encoding, target]);
    fixturePaths[ext] = target;
}
const fixtures = Object.fromEntries(await Promise.all(['mp3', 'flac'].map(async ext => [ext, await readFile(fixturePaths[ext])])));
const ends = new Map();
const interruptions = new Map();
const sockets = new Set();
const server = createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    try {
        if (url.pathname === '/') {
            response.setHeader('Content-Type', 'text/html; charset=utf-8');
            response.end('<button disabled>下载</button><script type="module" src="/harness.js"></script>');
        } else if (url.pathname === '/sw.js') {
            response.setHeader('Content-Type', 'text/javascript');
            response.end("importScripts('/folia-download-sw.js');");
        } else if (url.pathname === '/folia-download-sw.js') {
            response.setHeader('Content-Type', 'text/javascript');
            response.end(await readFile(path.join(root, 'public/folia-download-sw.js')));
        } else if (url.pathname === '/fixture') {
            const ext = url.searchParams.get('ext');
            const bytes = fixtures[ext];
            const mode = url.searchParams.get('mode');
            response.setHeader('Content-Type', 'audio/mpeg');
            response.setHeader('Content-Length', bytes.length);
            ends.set(ext, false);
            interruptions.set(mode, false);
            response.on('close', () => { if (offset < bytes.length) interruptions.set(mode, true); });
            let offset = 0;
            const send = () => {
                if (response.destroyed) return;
                const next = Math.min(bytes.length, offset + 4096);
                response.write(bytes.subarray(offset, next));
                offset = next;
                if (mode === 'network-error' && offset > bytes.length / 2) { response.destroy(); return; }
                if (offset === bytes.length) { ends.set(ext, true); response.end(); }
                else setTimeout(send, 80);
            };
            send();
        } else if (/^\/[\w.-]+\.js$/.test(url.pathname)) {
            response.setHeader('Content-Type', 'text/javascript');
            response.end(await readFile(path.join(out, url.pathname.slice(1))));
        } else { response.statusCode = 404; response.end(); }
    } catch (error) { response.statusCode = 500; response.end(String(error)); }
});
server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const origin = `http://127.0.0.1:${server.address().port}`;
let browser;
try {
    browser = await chromium.launch({ headless: true, channel: process.env.PLAYWRIGHT_CHANNEL || 'msedge' });
    const context = await browser.newContext({ acceptDownloads: true });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(String(error)));
    for (const ext of ['mp3', 'flac']) {
        await page.goto(`${origin}/?ext=${ext}`);
        await page.getByRole('button', { name: '下载', exact: true }).waitFor();
        await page.waitForFunction(() => !document.querySelector('button').disabled);
        const ready = page.waitForEvent('download');
        await page.getByRole('button', { name: '下载', exact: true }).click();
        const download = await ready;
        assert.equal(download.suggestedFilename(), `群青.${ext}`);
        assert.equal(ends.get(ext), false, 'browser must start saving before the HTTP source finishes');
        const target = path.join(out, `saved.${ext}`);
        await download.saveAs(target);
        assert.equal(await download.failure(), null);
        await page.waitForFunction(() => window.outcome?.kind === 'downloaded');
        const bytes = await readFile(target);
        const parsed = await parseBuffer(bytes, { path: target });
        assert.equal(parsed.common.title, '群青');
        assert.match(JSON.stringify(parsed.common.lyrics), /你好世界/);
        assert.deepEqual(Buffer.from(parsed.common.picture[0].data), Buffer.from(cover, 'base64'));
        if (ext === 'flac') {
            assert.equal(parsed.format.sampleRate, 192000);
            assert.equal(parsed.format.bitsPerSample, 24);
        }
        const checksum = file => execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-map', '0:a:0', '-f', 'hash', '-hash', 'sha256', '-'], { encoding: 'utf8' });
        assert.equal(checksum(target), checksum(fixturePaths[ext]), 'decoded audio must remain unchanged');
        console.log(`PASS ${ext}: native download before source EOF, correct filename, embedded lyrics/cover, unchanged decoded audio${ext === 'flac' ? ', 24-bit/192 kHz' : ''}`);
    }
    for (const mode of ['cancel', 'network-error']) {
        await page.goto(`${origin}/?ext=flac&mode=${mode}`);
        await page.waitForFunction(() => !document.querySelector('button').disabled);
        const ready = page.waitForEvent('download');
        await page.getByRole('button', { name: '下载', exact: true }).click();
        const download = await ready;
        if (mode === 'cancel') await download.cancel();
        assert.ok(await download.failure());
        await page.waitForFunction(() => Boolean(window.outcome?.error));
        assert.equal(interruptions.get(mode), true, `${mode} must stop the source request`);
        assert.equal(ends.get('flac'), false);
        console.log(`PASS ${mode}: browser reports failure and upstream transfer stops`);
    }
    assert.deepEqual(errors, []);
    await writeFile(path.join(out, 'result.json'), JSON.stringify({ passed: ['mp3', 'flac', 'cancel', 'network-error'], errors }, null, 2));
} finally {
    await browser?.close();
    for (const socket of sockets) socket.destroy();
    await new Promise(resolve => server.close(resolve));
}
