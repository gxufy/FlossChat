/* Paints for chatters outside Twitch by the accounts they linked (lib/linkedLooks). */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChatterinoPlusPaintView } from '@/lib/chatterinoPlusPaints';
import { flosschatPaintFor, lookupChatterinoPlusPaint } from '@/lib/communityBadges';
import { NO_JILTV_LOOK, lookupJilTVLook, lookupJilTVYouTubeLook, type JilTVPaintView } from '@/lib/jiltvCosmetics';
import { createLinkedLooks } from '@/lib/linkedLooks';
import { lookupSolrinoPaint } from '@/lib/solrinoPaints';
import type { SolrinoPaintView } from '@/lib/solrinoPaintsContract';

vi.mock('@/lib/communityBadges', () => ({ flosschatPaintFor: vi.fn(), lookupChatterinoPlusPaint: vi.fn() }));
vi.mock('@/lib/solrinoPaints', () => ({ lookupSolrinoPaint: vi.fn() }));
vi.mock('@/lib/jiltvCosmetics', () => ({ NO_JILTV_LOOK: {}, lookupJilTVLook: vi.fn(), lookupJilTVYouTubeLook: vi.fn() }));

const YOUTUBE_ID = 'UCrPseYLGpNygVi34QpGNqpA';
const jiltvPaint = (id: string) => ({ id, name: id }) as JilTVPaintView;
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.mocked(lookupJilTVLook).mockReset().mockResolvedValue(NO_JILTV_LOOK);
  vi.mocked(lookupJilTVYouTubeLook).mockReset().mockResolvedValue(NO_JILTV_LOOK);
  vi.mocked(lookupSolrinoPaint).mockReset().mockResolvedValue(undefined as never);
  vi.mocked(lookupChatterinoPlusPaint).mockReset().mockResolvedValue(null);
  vi.mocked(flosschatPaintFor).mockReset().mockResolvedValue(undefined as never);
});

function setup(options: { jiltv?: boolean; solrino?: boolean; chatterinoPlus?: boolean } = {}) {
  const onChange = vi.fn();
  const linked = createLinkedLooks({
    jiltv: true, solrino: true, chatterinoPlus: true, twitchChannel: 'streamer', youtubeChannelId: () => 'UCSJ4gkVC6NrvII8umztf0Ow', onChange, ...options,
  });
  return { linked, onChange };
}

describe('paints by linked accounts', () => {
  it('are looked up by the Twitch account linked at 7TV', async () => {
    vi.mocked(lookupJilTVLook).mockResolvedValue({ ...NO_JILTV_LOOK, paint: jiltvPaint('gold') });
    vi.mocked(lookupSolrinoPaint).mockResolvedValue({ id: 'sol' } as SolrinoPaintView);
    vi.mocked(lookupChatterinoPlusPaint).mockResolvedValue({ id: '3-8' } as ChatterinoPlusPaintView);
    const { linked, onChange } = setup();
    linked.seen('kick:676');
    await settle();
    expect(lookupJilTVLook).not.toHaveBeenCalled();
    linked.link('kick:676', { id: '71092938', login: 'xqc' });
    await settle();
    expect(lookupJilTVLook).toHaveBeenCalledWith('xqc', 'streamer');
    expect(lookupSolrinoPaint).toHaveBeenCalledWith('71092938');
    expect(linked.looks.get('kick:676')).toEqual({ twitchId: '71092938', jiltvPaint: jiltvPaint('gold'), solrinoPaint: { id: 'sol' }, chatterinoPlusPaint: { id: '3-8' } });
    expect(onChange).toHaveBeenCalledTimes(1);
    /* Nothing changed: nothing to redraw. */
    linked.seen('kick:676');
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("are JilTV's own for a YouTube chatter, linked or not", async () => {
    vi.mocked(lookupJilTVYouTubeLook).mockResolvedValue({ ...NO_JILTV_LOOK, paint: jiltvPaint('onYouTube') });
    vi.mocked(lookupJilTVLook).mockResolvedValue({ ...NO_JILTV_LOOK, paint: jiltvPaint('onTwitch') });
    const { linked } = setup();
    linked.seen(`youtube:${YOUTUBE_ID}`);
    await settle();
    expect(lookupJilTVYouTubeLook).toHaveBeenCalledWith(YOUTUBE_ID, 'UCSJ4gkVC6NrvII8umztf0Ow');
    expect(linked.looks.get(`youtube:${YOUTUBE_ID}`)?.jiltvPaint?.id).toBe('onYouTube');
    linked.link(`youtube:${YOUTUBE_ID}`, { id: '5', login: 'viewer' });
    await settle();
    expect(linked.looks.get(`youtube:${YOUTUBE_ID}`)).toMatchObject({ twitchId: '5', jiltvPaint: { id: 'onYouTube' } });
  });

  it('ask only the services switched on, and stop when told', async () => {
    const { linked, onChange } = setup({ jiltv: false, solrino: false, chatterinoPlus: false });
    linked.link('x:99', { id: '5', login: 'viewer' });
    await settle();
    expect(lookupJilTVLook).not.toHaveBeenCalled();
    expect(lookupSolrinoPaint).not.toHaveBeenCalled();
    expect(lookupChatterinoPlusPaint).not.toHaveBeenCalled();
    /* The account itself is kept: BTTV's paints go by it. */
    expect(linked.looks.get('x:99')).toEqual({ twitchId: '5' });
    linked.stop();
    linked.link('x:100', { id: '6', login: 'other' });
    await settle();
    expect(onChange).toHaveBeenCalledTimes(1);
  });
});
