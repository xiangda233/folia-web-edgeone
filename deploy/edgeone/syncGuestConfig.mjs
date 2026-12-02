import { readFileSync, writeFileSync } from 'node:fs';
const config = JSON.parse(readFileSync(new URL('../../src/extensions/guest/public-playlists.json', import.meta.url), 'utf8'));
const ids = config.playlists.filter(entry => entry.providerId === 'netease').map(entry => String(entry.id));
if (ids.some(id => !/^\d{1,20}$/.test(id))) throw new Error('Invalid NetEase guest playlist ID');
writeFileSync(new URL('../../cloud-functions/_shared/neteaseGuestConfig.mjs', import.meta.url), 'export default ' + JSON.stringify([...new Set(ids)]) + ';\n');
