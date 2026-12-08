// Keep the signed media capability's host rules identical in Node and edge runtimes.
const AUDIO_HOSTS = new Set(['ga-sycdn.kuwo.cn', 'bd-lv.kuwo.cn', 'bd-er.kuwo.cn']);
export function allowedBodianAudio(value) {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' && !url.port && !url.username && !url.password
            && AUDIO_HOSTS.has(url.hostname) && !url.hash && url.href.length < 1800 ? url : null;
    } catch { return null; }
}
