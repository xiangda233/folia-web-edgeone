// Isolated dependency probe: no upstream API calls or credential access.
export async function onRequestGet() {
    const base = { platform: 'qq', expectedVersion: '3.3.9', stage: 'edgeone-dependencies-v1' };
    const headers = { 'Cache-Control': 'no-store' };
    try {
        const loaded = await import('@yakult-green-tea/qq-music-api/serverless');
        const checks = { handler: typeof loaded.default === 'function' };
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
