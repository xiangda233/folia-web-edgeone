// Desktop Chrome, on a locally served guest build. Chromium's test switch accepts the real tab picker.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { chromium } = require('playwright-core');

(async () => {
    const root = process.env.WEBMUSIC_URL || 'http://127.0.0.1:4855/';
    const fixtureChrome = process.env.CHROMIUM_FIXTURE_PACKAGE && (await import(process.env.CHROMIUM_FIXTURE_PACKAGE)).default;
    const browser = await chromium.launch({
        executablePath: fixtureChrome ? await fixtureChrome.executablePath() : process.env.CHROME_EXECUTABLE,
        headless: !process.env.DISPLAY,
        args: fixtureChrome ? fixtureChrome.args : ['--no-sandbox', '--auto-accept-this-tab-capture', '--autoplay-policy=no-user-gesture-required'],
    });
    try {
        const page = await browser.newPage({
            locale: 'zh-CN', ignoreHTTPSErrors: true, reducedMotion: 'reduce', viewport: { width: 1280, height: 720 }, serviceWorkers: 'block',
        });
        const song = { id: 123111, name: 'Folia 视频测试曲', ar: [{ id: 30, name: 'Demo' }], al: { id: 40, name: 'Demo' }, dt: Number(process.env.TEST_DURATION_MS ?? 12000) };
        const cover = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="teal"/></svg>');
        song.al.picUrl = cover;
        const playlist = { id: 18563412205, name: '视频测试歌单', trackCount: 1, tracks: [song], trackIds: [{ id: song.id }], coverImgUrl: cover };
        const wav = fs.readFileSync(process.env.TEST_AUDIO);
        await page.route('**/*', async route => {
            const url = new URL(route.request().url());
            if (url.pathname.includes('/api/') || url.pathname === '/test-audio.wav') console.log('serving', url.pathname);
            if (url.hostname === new URL(root).hostname && url.pathname === '/test-audio.wav') {
                const range = /bytes=(\d+)-(\d*)/.exec(route.request().headers().range || '');
                if (!range) return route.fulfill({ body: wav, contentType: 'audio/wav', headers: {'accept-ranges': 'bytes', 'access-control-allow-origin': '*'} });
                const first = +range[1], last = range[2] ? Math.min(+range[2], wav.length - 1) : wav.length - 1;
                return route.fulfill({ status: 206, body: wav.subarray(first, last + 1), contentType: 'audio/wav', headers: {
                    'content-range': `bytes ${first}-${last}/${wav.length}`, 'accept-ranges': 'bytes', 'access-control-allow-origin': '*',
                } });
            }
            if (url.origin !== new URL(root).origin) return route.abort();
            if (!url.pathname.startsWith('/api/')) return route.continue();
            let json = { code: 200, data: {} };
            if (url.pathname.endsWith('/playlist/detail')) json = { code: 200, playlist };
            if (url.pathname.endsWith('/playlist/track/all') || url.pathname.endsWith('/song/detail')) json = { code: 200, songs: [song] };
            if (url.pathname.endsWith('/register/anonimous')) json = { code: 200, cookie: 'MUSIC_A=localtest' };
            if (url.pathname.includes('/song/url')) json = { code: 200, data: [{ code: 200, id: song.id, url: new URL('/test-audio.wav', root).href, size: wav.length, br: 128000, type: 'wav' }] };
            if (url.pathname.includes('/lyric')) json = { code: 200, lrc: { lyric: '[00:00.00]Folia 片段测试\n[00:05.00]歌词播放中\n[00:09.00]最后一行' } };
            return route.fulfill({ json });
        });
        if (fixtureChrome) await page.addInitScript(() => {
            const devices = navigator.mediaDevices;
            let handle;
            devices.setCaptureHandleConfig = config => { handle = config.handle; };
            devices.getDisplayMedia = async () => {
                const valid = window.mockCaptureMode !== 'wrong-tab';
                const hasAudio = window.mockCaptureMode !== 'no-audio';
                const canvas = document.createElement('canvas');
                canvas.width = 640; canvas.height = 360;
                const context = canvas.getContext('2d');
                const paint = () => {
                    context.fillStyle = 'darkslateblue'; context.fillRect(0, 0, 640, 360);
                    context.fillStyle = 'white'; context.font = '42px sans-serif';
                    context.fillText('Folia export test', 110, 150 + Math.sin(Date.now() / 300) * 25);
                };
                paint();
                const timer = setInterval(paint, 33);
                const stream = canvas.captureStream(30);
                const video = stream.getVideoTracks()[0];
                const settings = video.getSettings.bind(video);
                video.getSettings = () => ({ ...settings(), displaySurface: 'browser' });
                video.getCaptureHandle = () => ({ handle: valid ? handle : 'wrong-tab' });
                const source = [...document.querySelectorAll('audio')].find(a => a.currentSrc && !a.paused);
                const audio = source?.captureStream().getAudioTracks()[0];
                if (audio && hasAudio) stream.addTrack(audio);
                window.mockCapture = stream;
                const stop = video.stop.bind(video);
                video.stop = () => { clearInterval(timer); stop(); };
                return stream;
            };
        });
        page.setDefaultTimeout(12000);
        page.on('console', m => { if (/GuestCollection|PlaybackRecovery/.test(m.text())) console.log(m.text()); });
        page.on('requestfailed', r => { if (r.url().includes('test-audio')) console.log(r.failure(), r.url()); });
        page.on('pageerror', error => console.log('pageerror', error.message));
        await page.goto(root, { waitUntil: 'domcontentloaded' });
        const play = page.getByRole('button', { name: '播放全部', exact: true });
        const dock = page.locator('[data-wall-tools-dock] .lattice-tools');
        const openSettings = async () => {
            if (new URL(page.url()).hash === '#player') {
                await page.mouse.move(30, 32);
                await page.getByRole('button', { name: '返回主页', exact: true }).first().dispatchEvent('click', {}, { timeout: 6000 });
            }
            await dock.locator('button[title="墙面工具"]').first().dispatchEvent('click', {}, { timeout: 10000 });
            await dock.getByRole('menu').locator('[data-wall-tools-quick="open-settings"]').dispatchEvent('click', {}, { timeout: 12000 });
            const panel = page.locator('[data-ponder-page-scope="settings-page"]').filter({ visible: true });
            await panel.locator('aside').getByRole('button', { name: '播放控制', exact: true }).dispatchEvent('click', {}, { timeout: 12000 });
        };
        console.log('ready for playlist button');
        await play.first().click({ timeout: 12000 });
        console.log('clicked playlist button');
        await page.waitForFunction(() => [...document.querySelectorAll('audio')].some(a => a.currentTime > 0), undefined, { timeout: 12000 });
        console.log('audio is playing', page.url());
        await openSettings();
        console.log('opened playback settings');
        const start = page.getByRole('button', { name: '开始录制', exact: true });
        const capabilities = await page.evaluate(() => [!!navigator.mediaDevices?.getDisplayMedia, !!navigator.mediaDevices?.setCaptureHandleConfig]);
        console.log(fixtureChrome ? 'Chromium fixture capture:' : 'Chromium native capture:', capabilities);
        assert.deepEqual(capabilities, [true, true]);
        if (fixtureChrome) {
            for (const [mode, message] of [['wrong-tab', '请只选择当前 Folia 标签页'], ['no-audio', '浏览器没有共享标签页音频']]) {
                await page.evaluate(value => { window.mockCaptureMode = value; }, mode);
                await start.click({ timeout: 12000 });
                await page.getByText(message, { exact: false }).waitFor({ timeout: 5000 });
                assert.equal(await page.evaluate(() => mockCapture.getTracks().every(t => t.readyState === 'ended')), true);
            }
            await page.evaluate(() => { window.mockCaptureMode = 'valid'; });
        }
        await start.click({ timeout: 12000 });
        await page.waitForURL(url => url.hash === '#player', { timeout: 12000 });
        await page.waitForFunction(() => !!document.querySelector('style[data-folia-video-export-cursor-guard]'));
        await page.waitForTimeout(1300);
        await page.keyboard.press('Escape');
        await page.waitForFunction(() => !document.querySelector('style[data-folia-video-export-cursor-guard]'));
        console.log('PASS: Escape cancels capture and restores player UI');

        // Start again after cancellation on the same page. The whole-song command seeks to zero.
        await openSettings();
        const [download] = await Promise.all([page.waitForEvent('download', { timeout: Number(process.env.TEST_DURATION_MS ?? 12000) + 22000 }), start.click()]);
        assert.match(download.suggestedFilename(), /Folia 视频测试曲.*\.(mp4|webm)$/);
        assert.equal(await download.failure(), null);
        await download.saveAs(process.env.TEST_OUTPUT);
        console.log('PASS: the original player view records and downloads', download.suggestedFilename());
    } catch (error) {
        const page = browser.contexts()[0]?.pages()[0];
        if (page) console.error(await page.evaluate(() => [...document.querySelectorAll('audio')].map(a => [a.currentSrc, a.currentTime, a.readyState, a.paused, a.error?.message])).catch(() => []), await page.locator('body').innerText({timeout: 1500}).then(s => s.slice(0, 3200)).catch(() => 'No page text'));
        throw error;
    } finally {
        await browser.close();
    }
})().catch(error => { console.error(error.stack); process.exitCode = 1; });
