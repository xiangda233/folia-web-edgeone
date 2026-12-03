// Only these server-owned credentials may enter the read-only audio request.
export function parseServerAudioCookie(raw) {
    if (raw == null || raw === '') return null;
    if (typeof raw !== 'string' || raw.length > 16384 || /[\r\n]/.test(raw)) throw new Error('Invalid server audio cookie');
    if (!raw.trim()) return null;
    const cookie = Object.create(null);
    for (const part of raw.split(';')) {
        const index = part.indexOf('=');
        if (index < 1) continue;
        const key = part.slice(0, index).trim();
        const value = part.slice(index + 1).trim();
        if (['MUSIC_U', '__csrf'].includes(key) && value) cookie[key] = value;
    }
    if (!cookie.MUSIC_U) throw new Error('Invalid server audio cookie');
    return cookie;
}

// Return an audio projection, never the raw account-bearing response or Set-Cookie headers.
export function projectServerAudio(answer) {
    const body = answer?.body;
    if (!body || typeof body !== 'object' || !Array.isArray(body.data)) {
        return { status: 502, body: { code: 502, data: [] } };
    }
    const numbers = ['id', 'code', 'br', 'size', 'expi', 'fee', 'payed', 'flag', 'gain', 'peak'];
    const strings = ['url', 'type', 'level', 'encodeType', 'md5'];
    return {
        status: answer.status,
        body: {
            code: typeof body.code === 'number' ? body.code : 502,
            data: body.data.map(item => {
                const audio = {};
                if (!item || typeof item !== 'object') return audio;
                for (const key of numbers) if (typeof item[key] === 'number' && Number.isFinite(item[key])) audio[key] = item[key];
                for (const key of strings) if (typeof item[key] === 'string' || item[key] === null) audio[key] = item[key];
                if (typeof item.gain === 'string' && Number.isFinite(Number(item.gain))) audio.gain = Number(item.gain);
                if (item.freeTrialInfo === null) audio.freeTrialInfo = null;
                else if (item.freeTrialInfo && typeof item.freeTrialInfo === 'object') {
                    audio.freeTrialInfo = {};
                    for (const key of ['start', 'end']) {
                        if (typeof item.freeTrialInfo[key] === 'number') audio.freeTrialInfo[key] = item.freeTrialInfo[key];
                    }
                }
                return audio;
            }),
        },
    };
}
