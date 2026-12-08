// The optional deployment media relay belongs to this platform; other web deployments retain their direct URLs.
export function createWebAudioRelay(viteEnv: Record<string, unknown>, runtimeEnv: Record<string, unknown>,
    origin: string, error: (message: string) => Error): ((url: string) => string) | undefined {
    const configured = (viteEnv.MODE !== 'test' ? viteEnv.VITE_KUGOU_AUDIO_RELAY : '') || runtimeEnv.VITE_KUGOU_AUDIO_RELAY;
    const base = typeof configured === 'string' ? configured : '';
    if (!base || !origin) return undefined;
    return url => {
        const target = new URL(base, origin);
        if (target.origin !== origin) throw error('The audio relay must be same-origin');
        target.searchParams.set('url', url);
        return target.href;
    };
}
