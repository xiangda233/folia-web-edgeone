// The regular upstream endpoints only. Never retry an explicit entitlement denial,
// and never replace a usable preview with a different URL.
export type AudioAnswer = { code?: unknown; data?: Array<{ url?: unknown; code?: unknown; freeTrialInfo?: unknown }> };
const usable = (answer: AudioAnswer) => (answer.code == null || Number(answer.code) === 200)
    && typeof answer.data?.[0]?.url === 'string' && Boolean(answer.data[0].url);
const retryable = (answer: AudioAnswer) => Number(answer.code) === 200
    && Number(answer.data?.[0]?.code) === 404
    && !answer.data?.[0]?.url;
export async function resolveGuestAudio<T extends AudioAnswer>(
    requestedLevel: string,
    modern: (level: string) => Promise<T>,
    legacy: () => Promise<T>,
    mayFallback: () => boolean,
): Promise<{ answer: T; downgraded: boolean }> {
    const first = await modern(requestedLevel);
    if (usable(first) || !retryable(first) || !mayFallback()) return { answer: first, downgraded: false };
    let current = first;
    if (requestedLevel !== 'standard') {
        current = await modern('standard');
        if (usable(current) || !retryable(current) || !mayFallback()) return { answer: current, downgraded: true };
    }
    return { answer: await legacy(), downgraded: true };
}
