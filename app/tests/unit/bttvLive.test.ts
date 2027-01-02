/* BTTV's live emote changes (lib/bttvLive): the feed, the change rule on
 * Twitch's emote list, and a running overlay picking an added emote up
 * without a reload. Message shapes as BTTV sends them. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ParsedMessage, SevenTVEmote } from '@/lib/kick';
import {
  BTTV_LIVE_URL,
  applyBttvEmoteChange,
  parseBttvLiveMessage,
  startBttvLive,
} from '@/lib/bttvLive';
import { clearDrawn, drawParts } from '../fixtures/drawParts';

const ROOM = '1234';
const NEW_ID = '6512a0c1d1e2f3a4b5c6d7e8';
const OLD_ID = '5590b223b344e2c42a9e28e3';

class FakeSocket {
  static all: FakeSocket[] = [];
  static OPEN = 1;
  readyState = 1;
  readonly sent: unknown[] = [];
  closed = false;
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    FakeSocket.all.push(this);
  }
  send(data: string) { this.sent.push(data.startsWith('{') ? JSON.parse(data) : data); }
  close() { this.closed = true; }
  /* BTTV sends JSON text; Twitch IRC lines end in \r\n. */
  json(body: unknown) { this.onmessage?.({ data: JSON.stringify(body) }); }
  line(text: string) { this.onmessage?.({ data: `${text}\r\n` }); }
  drop() { this.onclose?.(); }
}

const created = (id: string, code: string, channel = `twitch:${ROOM}`) =>
  ({ name: 'emote_create', data: { channel, emote: { id, code, imageType: 'webp', animated: false, user: { id: 'u', name: 'streamer' } } } });

/* A BTTV Pro chatter announcing themselves, as BTTV sent it to listeners (2026-11-30), trimmed. */
const lookup = (userId: string, emotes: { id: string; code: string; width?: number }[], pro = true) => ({
  name: 'lookup_user',
  data: {
    name: 'hey_itscaleb', providerId: userId, channel: `twitch:${ROOM}`, pro, subscribed: false,
    emotes: emotes.map((entry) => ({
      ...entry, imageType: 'png', animated: false,
      user: { id: '5fead67f3edf1a2e56b73f54', name: 'hey_itscaleb', displayName: 'Hey_itsCaleb', providerId: userId },
      channel: 'hey_itscaleb',
      urlTemplate: `https://cdn.betterttv.net/emote/${entry.id}/{{image}}`,
      url: `https://cdn.betterttv.net/emote/${entry.id}/1x`,
    })),
    glow: false, usernameEffect: 'flare', usernameHoverEffect: 'bounce', usernameFont: 'typewriter',
    badge: { url: 'https://cdn.betterttv.net/badges/pro/0b58eba8-e49c-4ed7-ae7d-be0b524502e6.webp', startedAt: '2026-11-28T22:49:48.743Z' },
  },
});
const CALEB_POG = '60bdaadcf8b3f62601c39f35';

const emote = (name: string, image: string): SevenTVEmote => ({ name, image, height: 28, width: 28, zeroWidth: false, upscale: false });
const bttv = (name: string, id: string) => emote(name, `https://cdn.betterttv.net/emote/${id}/3x`);

describe('BTTV live messages', () => {
  it('reads added, renamed and removed channel emotes for this channel only', () => {
    expect(parseBttvLiveMessage(JSON.stringify(created(NEW_ID, 'catJAM')), `twitch:${ROOM}`)).toEqual({ kind: 'add', id: NEW_ID, code: 'catJAM' });
    expect(parseBttvLiveMessage(JSON.stringify({ name: 'emote_update', data: { channel: `twitch:${ROOM}`, emote: { id: NEW_ID, code: 'catJAM2' } } }), `twitch:${ROOM}`))
      .toEqual({ kind: 'add', id: NEW_ID, code: 'catJAM2' });
    expect(parseBttvLiveMessage(JSON.stringify({ name: 'emote_delete', data: { channel: `twitch:${ROOM}`, emoteId: NEW_ID } }), `twitch:${ROOM}`))
      .toEqual({ kind: 'remove', id: NEW_ID });
  });

  it('reads a BTTV Pro chatter\'s personal emotes, and none for one who isn\'t Pro', () => {
    expect(parseBttvLiveMessage(JSON.stringify(lookup('209732232', [{ id: CALEB_POG, code: 'calebPOG' }, { id: OLD_ID, code: 'wide', width: 53 }])), `twitch:${ROOM}`)).toEqual({
      kind: 'user',
      user: 'twitch:209732232',
      emotes: [bttv('calebPOG', CALEB_POG), { ...bttv('wide', OLD_ID), width: 53 }],
      paint: 'flare',
    });
    expect(parseBttvLiveMessage(JSON.stringify(lookup('209732232', [{ id: CALEB_POG, code: 'calebPOG' }], false)), `twitch:${ROOM}`))
      .toEqual({ kind: 'user', user: 'twitch:209732232', emotes: [], paint: null });
    /* Bad entries are skipped, a repeated name kept once, at most 50. */
    const many = Array.from({ length: 60 }, (_, i) => ({ id: i.toString(16).padStart(24, '0'), code: `e${i}` }));
    const parsed = parseBttvLiveMessage(JSON.stringify(lookup('1', [{ id: 'bad', code: 'x' }, { id: CALEB_POG, code: 'calebPOG' }, { id: OLD_ID, code: 'calebPOG' }, ...many])), `twitch:${ROOM}`);
    expect(parsed?.kind === 'user' && parsed.emotes.map((entry) => entry.name).slice(0, 2)).toEqual(['calebPOG', 'e0']);
    expect(parsed?.kind === 'user' && parsed.emotes.length).toBe(50);
    expect(parseBttvLiveMessage(JSON.stringify(lookup('not-a-number', [])), `twitch:${ROOM}`)).toBeNull();
  });

  it('ignores other channels, bad ids and names, and junk', () => {
    for (const body of [
      created(NEW_ID, 'catJAM', 'twitch:999'),
      created(NEW_ID, 'catJAM', ROOM),
      created('not-an-id', 'catJAM'),
      created(NEW_ID, 'has space'),
      created(NEW_ID, ''),
      { name: 'emote_delete', data: { channel: `twitch:${ROOM}`, emoteId: 42 } },
      { ...lookup('99', []), data: { ...lookup('99', []).data, channel: 'twitch:5' } },
      { name: 'emote_create' },
    ]) expect(parseBttvLiveMessage(JSON.stringify(body), `twitch:${ROOM}`)).toBeNull();
    expect(parseBttvLiveMessage('not json', `twitch:${ROOM}`)).toBeNull();
    expect(parseBttvLiveMessage(new ArrayBuffer(4), `twitch:${ROOM}`)).toBeNull();
    expect(parseBttvLiveMessage(`"${'x'.repeat(70_000)}"`, `twitch:${ROOM}`)).toBeNull();
  });
});

describe('BTTV changes on Twitch\'s emote list', () => {
  const ffz = emote('Same', 'https://cdn.frankerfacez.com/emote/1/4');
  const seventv = emote('Shared', 'https://cdn.7tv.app/emote/01ABC/4x.webp');
  const jiltv = emote('Jil', 'https://cdn.jiltv.app/emotes/01M/2/2x.webp');
  const list = [ffz, seventv, jiltv, bttv('OldName', OLD_ID)];

  it('adds a new emote, and replaces an FFZ or BTTV one of the same name', () => {
    expect(applyBttvEmoteChange(list, { kind: 'add', id: NEW_ID, code: 'catJAM' })).toEqual([...list, bttv('catJAM', NEW_ID)]);
    expect(applyBttvEmoteChange(list, { kind: 'add', id: NEW_ID, code: 'Same' })).toEqual([seventv, jiltv, bttv('OldName', OLD_ID), bttv('Same', NEW_ID)]);
  });

  it('leaves a 7TV or JilTV emote of the same name in place (they win, as on load)', () => {
    expect(applyBttvEmoteChange(list, { kind: 'add', id: NEW_ID, code: 'Shared' })).toBeNull();
    expect(applyBttvEmoteChange(list, { kind: 'add', id: NEW_ID, code: 'Jil' })).toBeNull();
    /* A rename onto a 7TV name still drops the old name. */
    expect(applyBttvEmoteChange(list, { kind: 'add', id: OLD_ID, code: 'Shared' })).toEqual([ffz, seventv, jiltv]);
  });

  it('renames an emote, and removes one', () => {
    expect(applyBttvEmoteChange(list, { kind: 'add', id: OLD_ID, code: 'NewName' })).toEqual([ffz, seventv, jiltv, bttv('NewName', OLD_ID)]);
    expect(applyBttvEmoteChange(list, { kind: 'remove', id: OLD_ID })).toEqual([ffz, seventv, jiltv]);
  });

  it('changes nothing when the list already matches', () => {
    expect(applyBttvEmoteChange(list, { kind: 'add', id: OLD_ID, code: 'OldName' })).toBeNull();
    expect(applyBttvEmoteChange(list, { kind: 'remove', id: NEW_ID })).toBeNull();
  });

  it('marks BTTV\'s known zero-width emotes', () => {
    expect(applyBttvEmoteChange([], { kind: 'add', id: '5e76d338d6581c3724c0f0b2', code: 'SoSnowy' })![0].zeroWidth).toBe(true);
  });
});

describe('the BTTV feed', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    FakeSocket.all = [];
  });
  afterEach(() => vi.useRealTimers());

  const start = (onChange = vi.fn()) => startBttvLive(`twitch:${ROOM}`, onChange, {
    socket: (url) => new FakeSocket(url),
    random: () => 0,
  });

  it('joins the channel on BTTV\'s socket and passes its changes on', () => {
    const onChange = vi.fn();
    start(onChange);
    const socket = FakeSocket.all[0];
    expect(socket.url).toBe(BTTV_LIVE_URL);
    expect(socket.url).toBe('wss://sockets.betterttv.net/ws');
    socket.onopen?.();
    expect(socket.sent).toEqual([{ name: 'join_channel', data: { name: `twitch:${ROOM}` } }]);
    socket.json(created(NEW_ID, 'catJAM'));
    socket.json(created(NEW_ID, 'other', 'twitch:5'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith({ kind: 'add', id: NEW_ID, code: 'catJAM' });
  });

  it('reconnects after 1 s, doubling, and starts over once BTTV talks again', () => {
    start();
    const waits: number[] = [];
    for (let attempt = 0; attempt < 4; attempt += 1) {
      const count = FakeSocket.all.length;
      FakeSocket.all.at(-1)!.drop();
      let waited = 0;
      while (FakeSocket.all.length === count) {
        vi.advanceTimersByTime(500);
        waited += 500;
      }
      waits.push(waited);
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000]);
    FakeSocket.all.at(-1)!.json({ name: 'something' });
    FakeSocket.all.at(-1)!.drop();
    vi.advanceTimersByTime(1_000);
    expect(FakeSocket.all).toHaveLength(6);
  });

  it('closes and stays closed when stopped, and does nothing for a bad channel id', () => {
    const stop = start();
    stop();
    expect(FakeSocket.all[0].closed).toBe(true);
    FakeSocket.all[0].drop();
    vi.advanceTimersByTime(10 * 60_000);
    expect(FakeSocket.all).toHaveLength(1);
    startBttvLive('twitch:streamer', vi.fn(), { socket: (url) => new FakeSocket(url) });
    expect(FakeSocket.all).toHaveLength(1);
  });
});

describe('BTTV changes on a running overlay', () => {
  const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.resetModules();
    FakeSocket.all = [];
    window.localStorage.clear();
    vi.stubGlobal('EventSource', class {
      readyState = 0;
      onopen = null;
      onmessage = null;
      onerror = null;
      constructor(readonly url: string) {}
      addEventListener() {}
      removeEventListener() {}
      close() {}
    });
    vi.stubGlobal('WebSocket', FakeSocket);
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.startsWith('/api/twitch/emote-resources?channelId=')) {
        return json({ bttvChannel: { channelEmotes: [{ id: OLD_ID, code: 'OldOne' }], sharedEmotes: [] } });
      }
      if (url === 'https://api.jiltv.app/v1/sets/global') return json({ sets: [], cdn: 'https://cdn.jiltv.app/emotes' });
      if (url === `https://api.jiltv.app/v1/channels/twitch/${ROOM}/bootstrap`) {
        return json({ set: { emotes: [{ id: '01M5FQEEW4EM9T7GPPQ4XBB45E', name: 'ApuGuitar', v: 2, w: 32, h: 32, f: 1 }] }, cdn: 'https://cdn.jiltv.app/emotes' });
      }
      /* The refresh asks 7TV's global set first. */
      if (url === 'https://7tv.io/v3/emote-sets/global') return json({ id: 'global', emotes: [] });
      return new Response('{}', { status: 404 });
    }));
  });
  afterEach(() => {
    clearDrawn();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  async function overlay(query: Record<string, string> = {}) {
    const { startMultichatRuntime } = await import('@/lib/multichatRuntime');
    let shown: ParsedMessage[] = [];
    const stop = startMultichatRuntime(
      { twitch: 'streamer', animation: 'none', ...query },
      {
        onConfig: () => undefined,
        onLoaderPhase: () => undefined,
        onMessages: (messages) => { shown = messages; },
        onFadingIds: () => undefined,
        onSharedChat: () => undefined,
        onError: () => undefined,
      },
    )!;
    await vi.advanceTimersByTimeAsync(50);
    const twitch = FakeSocket.all.filter((socket) => socket.url.includes('twitch')).at(-1)!;
    const opened = FakeSocket.all.length;
    twitch.onopen?.();
    twitch.line(`@room-id=${ROOM} :tmi.twitch.tv ROOMSTATE #streamer`);
    await vi.advanceTimersByTimeAsync(500);
    let count = 0;
    return {
      stop,
      twitch,
      bttv: () => FakeSocket.all.slice(opened).filter((socket) => socket.url === BTTV_LIVE_URL),
      say: async (text: string) => {
        count += 1;
        twitch.line(`@badges=;display-name=Viewer;id=m${count};user-id=99 :viewer!viewer@viewer.tmi.twitch.tv PRIVMSG #streamer :${text}`);
        await vi.advanceTimersByTimeAsync(3_000);
        return `m${count}`;
      },
      identity: (id: string) => shown.find((row) => row.id.includes(id))!.identity,
      images: (id: string) => {
        const message = shown.find((row) => row.id.includes(id))!;
        return [...drawParts(message.message).container.querySelectorAll('img')].map((img) => img.getAttribute('src') ?? '');
      },
    };
  }

  it('shows an emote the streamer just added, renamed or removed, without a reload', async () => {
    const shown = await overlay();
    const [bttvSocket] = shown.bttv();
    expect(bttvSocket).toBeDefined();
    bttvSocket.onopen?.();
    expect(bttvSocket.sent).toEqual([{ name: 'join_channel', data: { name: `twitch:${ROOM}` } }]);

    const before = await shown.say('catJAM OldOne');
    expect(shown.images(before)).toEqual([`https://cdn.betterttv.net/emote/${OLD_ID}/3x`]);
    bttvSocket.json(created(NEW_ID, 'catJAM'));
    bttvSocket.json({ name: 'emote_delete', data: { channel: `twitch:${ROOM}`, emoteId: OLD_ID } });
    await vi.advanceTimersByTimeAsync(100);
    const after = await shown.say('catJAM OldOne');
    expect(shown.images(after)).toEqual([`https://cdn.betterttv.net/emote/${NEW_ID}/3x`]);
    /* Rows already shown follow, as with 7TV's changes. */
    expect(shown.images(before)).toEqual([`https://cdn.betterttv.net/emote/${NEW_ID}/3x`]);
    shown.stop();
    expect(bttvSocket.closed).toBe(true);
  });

  it('keeps its changes through an emote refresh that BTTV\'s cached list hasn\'t caught up with', async () => {
    const shown = await overlay();
    const [bttvSocket] = shown.bttv();
    bttvSocket.json(created(NEW_ID, 'catJAM'));
    await vi.advanceTimersByTimeAsync(100);
    /* The streamer reloads the emotes; BTTV's list still has only OldOne. */
    shown.twitch.line('@badges=broadcaster/1;display-name=Streamer;id=r1;user-id=1234 :streamer!streamer@streamer.tmi.twitch.tv PRIVMSG #streamer :!multichat refresh emotes');
    await vi.advanceTimersByTimeAsync(3_000);
    const asked = vi.mocked(fetch).mock.calls.filter(([input]) => String(input).startsWith('/api/twitch/emote-resources?')).length;
    expect(asked).toBeGreaterThan(1);
    const id = await shown.say('catJAM OldOne');
    expect(shown.images(id)).toEqual([`https://cdn.betterttv.net/emote/${NEW_ID}/3x`, `https://cdn.betterttv.net/emote/${OLD_ID}/3x`]);
    /* Still one BTTV socket for the channel. */
    expect(shown.bttv()).toHaveLength(1);
    shown.stop();
  });

  const wearing = (usernameEffect: string | null) => {
    const { data } = lookup('99', []);
    return { name: 'lookup_user', data: { ...data, usernameEffect } };
  };

  it('shows the name effect a Pro chatter wears, also after a reload, until they take it off', async () => {
    const shown = await overlay();
    const id = await shown.say('hi');
    expect(shown.identity(id).background).toBe('');
    shown.bttv()[0].json(wearing('midas'));
    await vi.advanceTimersByTimeAsync(100);
    expect(shown.identity(id).background).toContain('username_effects/midas.png');
    expect(shown.identity(id).animation).toContain('gx-bttv-drift');
    shown.stop();

    vi.resetModules();
    const later = await overlay();
    const back = await later.say('back');
    expect(later.identity(back).background).toContain('username_effects/midas.png');
    later.bttv()[0].json(wearing(null));
    await vi.advanceTimersByTimeAsync(100);
    expect(later.identity(back).background).toBe('');
    later.stop();
  });

  it('follows the feed for paints alone with 7TV and BTTV emotes off, and not at all with both off', async () => {
    const shown = await overlay({ sevenTVEmotesEnabled: 'false' });
    shown.bttv()[0].json(wearing('glow'));
    shown.bttv()[0].json(created(NEW_ID, 'catJAM'));
    const id = await shown.say('catJAM');
    expect(shown.identity(id).filter).toContain('drop-shadow');
    expect(shown.images(id)).toEqual([]);
    shown.stop();

    vi.resetModules();
    const off = await overlay({ sevenTVEmotesEnabled: 'false', bttvPaintsEnabled: 'false' });
    expect(off.bttv()).toHaveLength(0);
    expect(off.identity(await off.say('hi')).background).toBe('');
    off.stop();
  });

  it('shows a BTTV Pro chatter\'s personal emotes in their own messages', async () => {
    const shown = await overlay();
    const [bttvSocket] = shown.bttv();
    const before = await shown.say('calebPOG');
    expect(shown.images(before)).toEqual([]);
    bttvSocket.json(lookup('99', [{ id: CALEB_POG, code: 'calebPOG' }]));
    await vi.advanceTimersByTimeAsync(100);
    /* Their row already shown picks it up; a new one has it. */
    expect(shown.images(before)).toEqual([`https://cdn.betterttv.net/emote/${CALEB_POG}/3x`]);
    expect(shown.images(await shown.say('calebPOG'))).toEqual([`https://cdn.betterttv.net/emote/${CALEB_POG}/3x`]);
    /* Someone else saying it gets plain text. */
    shown.twitch.line('@badges=;display-name=Other;id=o1;user-id=77 :other!other@other.tmi.twitch.tv PRIVMSG #streamer :calebPOG');
    await vi.advanceTimersByTimeAsync(3_000);
    expect(shown.images('o1')).toEqual([]);
    /* No longer Pro: gone. */
    bttvSocket.json(lookup('99', [{ id: CALEB_POG, code: 'calebPOG' }], false));
    await vi.advanceTimersByTimeAsync(100);
    expect(shown.images(await shown.say('calebPOG'))).toEqual([]);
    shown.stop();
  });

  it('never opens BTTV\'s socket with 7TV emotes and BTTV paints off, JilTV emotes on or not', async () => {
    const off = await overlay({ sevenTVEmotesEnabled: 'false', bttvPaintsEnabled: 'false' });
    expect(off.bttv()).toEqual([]);
    off.stop();
    const jiltvOnly = await overlay({ sevenTVEmotesEnabled: 'false', bttvPaintsEnabled: 'false', jiltvEmotesEnabled: 'true' });
    /* JilTV's list did load, so the overlay got as far as BTTV's turn. */
    expect(jiltvOnly.images(await jiltvOnly.say('ApuGuitar'))).toEqual(['https://cdn.jiltv.app/emotes/01M5FQEEW4EM9T7GPPQ4XBB45E/2/2x.webp']);
    expect(jiltvOnly.bttv()).toEqual([]);
    jiltvOnly.stop();
  });
});
