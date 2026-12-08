import type { StatusMessage } from '../../../../types';
import { cancelStatusLoading, completeStatusLoading, failStatusLoading } from '../../../../stores/useStatusMessageStore';

// A resolved address or finished lyric request is not proof that the media element has started.
export function watchPlaybackLoading(loading: StatusMessage | null, audio: HTMLAudioElement | null, source: string,
    isCurrent: () => boolean, successText: string, errorText: string): (() => void) & { pending: () => boolean } {
    if (!loading || !audio) {
        cancelStatusLoading(loading);
        return Object.assign(() => {}, { pending: () => false });
    }
    const media = audio;
    let settled = false;
    const release = () => {
        media.removeEventListener('playing', playing);
        media.removeEventListener('error', failed);
        media.removeEventListener('pause', cancelled);
    };
    const settle = (outcome: 'success' | 'error' | 'cancel') => {
        if (settled) return;
        settled = true;
        release();
        if (!isCurrent() || outcome === 'cancel') cancelStatusLoading(loading);
        else if (outcome === 'error') failStatusLoading(loading, errorText);
        else completeStatusLoading(loading, successText);
    };
    const matches = () => media.getAttribute('src') === source;
    function playing() { if (matches() && !media.paused && media.readyState >= 3) settle('success'); }
    function failed() { if (matches() && media.error) settle('error'); }
    function cancelled() { if (matches() && media.paused) settle('cancel'); }
    media.addEventListener('playing', playing);
    media.addEventListener('error', failed);
    media.addEventListener('pause', cancelled);
    if (matches() && media.error) failed();
    else if (matches() && !media.paused && media.readyState >= 3 && media.currentTime > 0) playing();
    return Object.assign(() => settle('cancel'), { pending: () => !settled });
}
