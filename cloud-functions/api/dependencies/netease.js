// Isolated dependency probe: no upstream API calls or credential access.
export async function onRequestGet() {
    const base = { platform: 'netease', expectedVersion: '4.41.1', stage: 'edgeone-dependencies-v1' };
    const headers = { 'Cache-Control': 'no-store' };
    try {
        const loaded = await import('@neteasecloudmusicapienhanced/api');
        const api = loaded.default ?? loaded;
        const checks = Object.fromEntries(["cloudsearch","login_qr_key","login_qr_create","login_qr_check","song_url_v1","lyric"].map((key) => [key, typeof api[key] === 'function']));
        const ok = Object.values(checks).every(Boolean);
        return Response.json({ ...base, status: ok ? 'ok' : 'missing-exports', imported: true, checks }, {
            status: ok ? 200 : 503, headers,
        });
    } catch (error) {
        const known = ['MODULE_NOT_FOUND', 'ERR_MODULE_NOT_FOUND', 'ENOENT', 'EACCES', 'EROFS', 'ERR_PACKAGE_PATH_NOT_EXPORTED', 'ERR_DLOPEN_FAILED', 'ERR_REQUIRE_ESM'];
        const code = known.includes(error?.code) ? error.code : 'IMPORT_FAILED';
        return Response.json({ ...base, status: 'error', imported: false, code }, { status: 503, headers });
    }
}
