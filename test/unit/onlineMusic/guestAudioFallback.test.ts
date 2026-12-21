import { describe, expect, it, vi } from 'vitest';
import { resolveGuestAudio } from '../../../sources/netease/core/guestAudioFallback';

const missing = { code: 200, data: [{ code: 404, url: null }] };
const preview = { code: 200, data: [{ code: 200, url: 'https://example.test/preview', freeTrialInfo: { start: 0, end: 30 } }] };
const denied = { code: 200, data: [{ code: -110, url: null }] };
describe('EdgeOne anonymous audio compatibility', () => {
    it('keeps an original preview without retrying', async () => {
        const modern = vi.fn(async () => preview);
        const legacy = vi.fn(async () => missing);
        expect(await resolveGuestAudio<typeof preview | typeof missing>('exhigh', modern, legacy, () => true)).toEqual({ answer: preview, downgraded: false });
        expect(modern).toHaveBeenCalledTimes(1);
        expect(legacy).not.toHaveBeenCalled();
    });
    it('tries standard and then legacy only for missing audio', async () => {
        const modern = vi.fn(async () => missing);
        const legacy = vi.fn(async () => preview);
        expect(await resolveGuestAudio<typeof preview | typeof missing>('exhigh', modern, legacy, () => true)).toEqual({ answer: preview, downgraded: true });
        expect(modern.mock.calls).toEqual([['exhigh'], ['standard']]);
        expect(legacy).toHaveBeenCalledTimes(1);
    });
    it('does not retry an explicit entitlement denial', async () => {
        const modern = vi.fn(async () => denied);
        const legacy = vi.fn(async () => preview);
        expect((await resolveGuestAudio<typeof preview | typeof missing>('standard', modern, legacy, () => true)).answer).toEqual(denied);
        expect(legacy).not.toHaveBeenCalled();
    });
    it('does not retry after authentication changes', async () => {
        const modern = vi.fn(async () => missing);
        const legacy = vi.fn(async () => preview);
        await resolveGuestAudio<typeof preview | typeof missing>('exhigh', modern, legacy, () => false);
        expect(modern).toHaveBeenCalledTimes(1);
        expect(legacy).not.toHaveBeenCalled();
    });
    it('does not repeat standard when already requested', async () => {
        const modern = vi.fn(async () => missing);
        const legacy = vi.fn(async () => missing);
        expect((await resolveGuestAudio<typeof preview | typeof missing>('standard', modern, legacy, () => true)).answer).toEqual(missing);
        expect(modern).toHaveBeenCalledTimes(1);
        expect(legacy).toHaveBeenCalledTimes(1);
    });
});
