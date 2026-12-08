// Carry one authenticated ciphertext across bounded HttpOnly cookies, retaining legacy single-cookie sessions.
export const ACCOUNT = '__Host-folia-qishui';
const CHUNK_SIZE = 3500;
const CHUNK_COUNT = 3;
export const MAX_ACCOUNT_TOKEN = CHUNK_SIZE * CHUNK_COUNT;
export const qishuiCookie = (name, value = '', seconds = 0) => `${name}=${value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${seconds}`;
export const qishuiCookieValue = (request, name) => request.headers.get('cookie')?.split(';').map(s => s.trim())
    .find(s => s.startsWith(name + '='))?.slice(name.length + 1);
const chunkName = index => index === 0 ? ACCOUNT : `${ACCOUNT}-${index}`;
export const clearAccountCookies = () => Array.from({ length: CHUNK_COUNT }, (_, index) => qishuiCookie(chunkName(index)));

export function accountCookiesFor(token, seconds) {
    if (typeof token !== 'string' || !/^[\w-]+$/.test(token) || token.length > MAX_ACCOUNT_TOKEN) return null;
    if (token.length <= 3650) {
        return [qishuiCookie(ACCOUNT, token, seconds), ...clearAccountCookies().slice(1)];
    }
    const count = Math.ceil(token.length / CHUNK_SIZE);
    return Array.from({ length: CHUNK_COUNT }, (_, index) => {
        if (index >= count) return qishuiCookie(chunkName(index));
        const chunk = token.slice(index * CHUNK_SIZE, (index + 1) * CHUNK_SIZE);
        return qishuiCookie(chunkName(index), index === 0 ? `v2.${count}.${chunk}` : chunk, seconds);
    });
}

export function readAccountToken(request) {
    const first = qishuiCookieValue(request, ACCOUNT);
    if (typeof first !== 'string') return null;
    if (!first.startsWith('v2.')) return first.length <= 3650 ? first : null;
    const match = /^v2\.([23])\.([\w-]+)$/.exec(first);
    if (!match || match[2].length !== CHUNK_SIZE) return null;
    const count = Number(match[1]);
    let token = match[2];
    for (let index = 1; index < count; index++) {
        const chunk = qishuiCookieValue(request, chunkName(index));
        if (typeof chunk !== 'string' || !/^[\w-]+$/.test(chunk) || chunk.length > CHUNK_SIZE
            || (index < count - 1 && chunk.length !== CHUNK_SIZE)) return null;
        token += chunk;
    }
    return token;
}
