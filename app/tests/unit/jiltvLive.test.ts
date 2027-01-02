// @vitest-environment node
/* JilTV's live cosmetics feed on the server (lib/server/jiltvLive): one
   socket, resumed from the newest event; changed chatters forgotten and
   passed on to overlays. Message shapes as JilTV sent them (2026-11-30). */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  JILTV_EVENTS_PROTOCOL,
  JILTV_EVENTS_URL,
  JILTV_LIVE_BATCH_MS,
  JILTV_LIVE_IDLE_CHECK_MS,
  JILTV_LIVE_IDLE_STOP_MS,
  JILTV_LIVE_MAX_BATCH_LOGINS,
  JILTV_LIVE_MAX_RETRY_MS,
  jiltvEventIdAfter,
  jiltvLiveRunning,
  openJilTVSocketWithWs,
  startJilTVLiveForTests,
  stopJilTVLiveForTests,
  type JilTVLiveSocket,
  type JilTVLiveUpdate,
} from '@/lib/server/jiltvLive';
import {
  __resetOverlayLiveHubForTests,
  addOverlayLiveSink,
  broadcastOverlayBadgeEvent,
} from '@/lib/server/overlayLiveHub';

class FakeSocket {
  readonly sent: unknown[] = [];
  terminated = false;
  private readonly listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  constructor(readonly url: string, readonly protocol: string) {}
  on(event: string, listener: (...args: unknown[]) => void) {
    this.listeners.set(event, [...(this.listeners.get(event) ?? []), listener]);
  }
  emit(event: string, ...args: unknown[]) {
    for (const listener of this.listeners.get(event) ?? []) listener(...args);
  }
  send(data: string) { this.sent.push(JSON.parse(data)); }
  terminate() {
    if (this.terminated) return;
    this.terminated = true;
    this.emit('close', 1006);
  }
  open() { this.emit('open'); }
  /* ws hands messages over as Buffers. */
  message(body: unknown) { this.emit('message', Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))); }
}

const HELLO = { heartbeat: 25_000, max_topics: 100, op: 'hello', v: 1 };
const subscribed = (id = '1796070350699-0', resync = false) => ({ op: 'subscribed', t: 'cosmetics', id, resync });
const looks = (id: string, login: string, p: string | null = '01M5TBADDDFWXTBG30A90BDEQ7') => ({
  op: 'event', t: 'cosmetics', id, type: 'user.cosmetics',
  d: { b: null, bn: null, ch: false, d: null, login, p },
});

let sockets: FakeSocket[];
let forgotten: { logins: readonly string[] | 'all'; id: string }[];
let broadcasts: JilTVLiveUpdate[];
let connections: number;

function start() {
  startJilTVLiveForTests({
    open: (url, protocol) => {
      const socket = new FakeSocket(url, protocol);
      sockets.push(socket);
      return socket as unknown as JilTVLiveSocket;
    },
    forget: (logins, id) => { forgotten.push({ logins, id }); },
    broadcast: (update) => { broadcasts.push(update); },
    connections: () => connections,
    random: () => 0,
  });
}

/** The newest socket, opened and subscribed. */
function ready(id?: string, resync?: boolean) {
  const socket = sockets.at(-1)!;
  socket.open();
  socket.message(HELLO);
  socket.message(subscribed(id, resync));
  return socket;
}

beforeEach(() => {
  vi.useFakeTimers();
  sockets = [];
  forgotten = [];
  broadcasts = [];
  connections = 1;
});

afterEach(() => {
  stopJilTVLiveForTests();
  __resetOverlayLiveHubForTests();
  vi.useRealTimers();
});

describe('JilTV live cosmetics feed', () => {
  it('opens JilTV\'s documented socket and follows the cosmetics topic', () => {
    start();
    expect(sockets).toHaveLength(1);
    expect(sockets[0].url).toBe(JILTV_EVENTS_URL);
    expect(sockets[0].url).toBe('wss://api.jiltv.app/v1/events/ws');
    expect(sockets[0].protocol).toBe(JILTV_EVENTS_PROTOCOL);
    sockets[0].open();
    expect(sockets[0].sent).toEqual([{ op: 'subscribe', topics: [{ t: 'cosmetics' }] }]);
    expect(jiltvLiveRunning()).toBe(true);
  });

  it('forgets a chatter who changed at once and tells overlays once a second, each chatter once', () => {
    start();
    const socket = ready();
    socket.message(looks('1796070350700-0', 'Alice'));
    socket.message(looks('1796070350701-0', 'bob', null));
    socket.message(looks('1796070350702-0', 'alice'));
    expect(forgotten).toEqual([
      { logins: ['alice'], id: '1796070350700-0' },
      { logins: ['bob'], id: '1796070350701-0' },
      { logins: ['alice'], id: '1796070350702-0' },
    ]);
    vi.advanceTimersByTime(JILTV_LIVE_BATCH_MS - 1);
    expect(broadcasts).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(broadcasts).toEqual([{ t: 'looks', logins: ['alice', 'bob'] }]);
  });

  it('resumes from the newest event after a drop, and ignores what it already had', () => {
    start();
    let socket = ready();
    socket.message(looks('1796070350700-0', 'alice'));
    socket.terminate();
    vi.advanceTimersByTime(999);
    expect(sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sockets).toHaveLength(2);
    socket = sockets[1];
    socket.open();
    expect(socket.sent).toEqual([{ op: 'subscribe', topics: [{ t: 'cosmetics', since: '1796070350700-0' }] }]);
    /* JilTV confirms with its newest position, then sends what was missed. */
    socket.message(subscribed('1796070350800-0'));
    socket.message(looks('1796070350700-0', 'alice'));
    socket.message(looks('1796070350750-1', 'bob'));
    expect(forgotten.map((entry) => entry.logins)).toEqual([['alice'], ['bob']]);
    /* The next drop resumes from the last event received, not the confirmation. */
    socket.terminate();
    vi.advanceTimersByTime(1_000);
    sockets[2].open();
    expect(sockets[2].sent).toEqual([{ op: 'subscribe', topics: [{ t: 'cosmetics', since: '1796070350750-1' }] }]);
  });

  it('a first subscription starts from JilTV\'s newest position', () => {
    start();
    ready('1796070350699-0').terminate();
    vi.advanceTimersByTime(1_000);
    sockets[1].open();
    expect(sockets[1].sent).toEqual([{ op: 'subscribe', topics: [{ t: 'cosmetics', since: '1796070350699-0' }] }]);
  });

  it('forgets everything and tells overlays to, when JilTV says events were lost', () => {
    start();
    const socket = ready('1796070350699-0', true);
    socket.message(looks('1796070350700-0', 'alice'));
    expect(forgotten[0]).toEqual({ logins: 'all', id: '1796070350699-0' });
    vi.advanceTimersByTime(JILTV_LIVE_BATCH_MS);
    expect(broadcasts).toEqual([{ t: 'reload' }]);
  });

  it('tells overlays to forget everything when too many changed at once', () => {
    start();
    const socket = ready();
    for (let i = 0; i <= JILTV_LIVE_MAX_BATCH_LOGINS; i += 1) socket.message(looks(`1796070350700-${i}`, `u${i}`));
    vi.advanceTimersByTime(JILTV_LIVE_BATCH_MS);
    expect(broadcasts).toEqual([{ t: 'reload' }]);
  });

  it("passes on YouTube chatters who changed, by channel id, letter for letter", () => {
    start();
    ready().message({
      op: 'event', t: 'cosmetics', id: '1796070350701-0', type: 'youtube.cosmetics',
      d: { id: 'UCrPseYLGpNygVi34QpGNqpA', p: null },
    });
    vi.advanceTimersByTime(JILTV_LIVE_BATCH_MS);
    expect(broadcasts).toEqual([{ t: 'looks', logins: ['UCrPseYLGpNygVi34QpGNqpA'] }]);
  });

  it('ignores personal emotes, other topics, old events, bad logins and junk', () => {
    start();
    const socket = ready();
    socket.message({
      op: 'event', t: 'cosmetics', id: '1796070350700-0', type: 'user.personal_emotes',
      d: { cdn: 'https://cdn.jiltv.app/emotes', ch: false, emotes: [], login: 'bakinto' },
    });
    socket.message({ ...looks('1796070350701-0', 'alice'), t: 'twitch:123' });
    socket.message(looks('1796070350600-0', 'old'));
    socket.message(looks('1796070350702-0', 'not a login'));
    socket.message(looks('bad id', 'carol'));
    socket.message({ op: 'event', t: 'cosmetics', id: '1796070350703-0', type: 'user.cosmetics', d: 'x' });
    socket.message({ op: 'hb' });
    socket.message({ op: 'error', code: 'x', message: 'y', t: 'cosmetics' });
    socket.message({ op: 'something.new' });
    socket.message('not json');
    socket.message('x'.repeat(300 * 1024));
    vi.advanceTimersByTime(JILTV_LIVE_BATCH_MS);
    expect(forgotten).toEqual([]);
    expect(broadcasts).toEqual([]);
    expect(socket.terminated).toBe(false);
  });

  it('reopens a socket that goes quiet for two heartbeats, as long as hello says', () => {
    start();
    const socket = sockets[0];
    socket.open();
    socket.message({ ...HELLO, heartbeat: 10_000 });
    socket.message(subscribed());
    vi.advanceTimersByTime(15_000);
    socket.message({ op: 'hb' });
    vi.advanceTimersByTime(19_999);
    expect(socket.terminated).toBe(false);
    vi.advanceTimersByTime(1);
    expect(socket.terminated).toBe(true);
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(2);
  });

  it('reconnects at once when JilTV says it is restarting', () => {
    start();
    ready().message({ op: 'reconnect' });
    expect(sockets[0].terminated).toBe(true);
    vi.advanceTimersByTime(0);
    expect(sockets).toHaveLength(2);
  });

  it('backs off from 1 s, doubling to a minute, while it can\'t subscribe; a subscription starts over', () => {
    start();
    const waits: number[] = [];
    for (let attempt = 0; attempt < 8; attempt += 1) {
      const count = sockets.length;
      sockets.at(-1)!.terminate();
      let waited = 0;
      while (sockets.length === count) {
        vi.advanceTimersByTime(250);
        waited += 250;
      }
      waits.push(waited);
    }
    expect(waits).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 32_000, JILTV_LIVE_MAX_RETRY_MS, JILTV_LIVE_MAX_RETRY_MS]);
    ready().terminate();
    vi.advanceTimersByTime(1_000);
    expect(sockets).toHaveLength(10);
  });

  it('closes two minutes after the last overlay showing badges leaves', () => {
    start();
    ready().message(looks('1796070350700-0', 'alice'));
    connections = 0;
    vi.advanceTimersByTime(JILTV_LIVE_IDLE_CHECK_MS);
    expect(jiltvLiveRunning()).toBe(true);
    vi.advanceTimersByTime(JILTV_LIVE_IDLE_STOP_MS);
    expect(jiltvLiveRunning()).toBe(false);
    expect(sockets.every((socket) => socket.terminated)).toBe(true);
    const opened = sockets.length;
    vi.advanceTimersByTime(10 * 60_000);
    expect(sockets).toHaveLength(opened);
  });

  it('compares JilTV event ids by time, then sequence', () => {
    expect(jiltvEventIdAfter('1796070350700-0', '')).toBe(true);
    expect(jiltvEventIdAfter('1796070350700-1', '1796070350700-0')).toBe(true);
    expect(jiltvEventIdAfter('1796070350701-0', '1796070350700-9')).toBe(true);
    expect(jiltvEventIdAfter('1796070350700-0', '1796070350700-0')).toBe(false);
    expect(jiltvEventIdAfter('999-0', '1796070350700-0')).toBe(false);
  });
});

describe('the jiltv event on the overlay live connection', () => {
  it('goes to connections that show badges (b=1) only', async () => {
    const chunks: [string, string][] = [];
    const sink = (name: string) => ({ write: (chunk: string) => { chunks.push([name, chunk]); return true; } });
    await addOverlayLiveSink(sink('badges') as never, 'a', [], true);
    await addOverlayLiveSink(sink('plain') as never, 'b', [], false);
    chunks.length = 0;
    expect(broadcastOverlayBadgeEvent('jiltv', { t: 'looks', logins: ['alice'] })).toBe(1);
    expect(chunks).toEqual([['badges', 'event: jiltv\ndata: {"t":"looks","logins":["alice"]}\n\n']]);
  });
});

describe('the feed over a real socket (the ws package, a local stand-in for JilTV)', () => {
  it('agrees the subprotocol, reads compressed text frames and resumes after JilTV closes', async () => {
    vi.useRealTimers();
    type ServerSocket = { on(event: 'message', listener: (data: unknown) => void): void; send(data: string): void; close(code?: number): void };
    type Server = {
      on(event: 'connection', listener: (socket: ServerSocket, request: { headers: Record<string, string | undefined> }) => void): void;
      once(event: 'listening', listener: () => void): void;
      address(): unknown;
      close(callback: () => void): void;
    };
    /* The ws package has no types here (the server code avoids them too). */
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { WebSocketServer } = require('ws') as { WebSocketServer: new (options: Record<string, unknown>) => Server };
    const server = new WebSocketServer({
      port: 0,
      perMessageDeflate: true,
      handleProtocols: (protocols: Set<string>) => (protocols.has(JILTV_EVENTS_PROTOCOL) ? JILTV_EVENTS_PROTOCOL : false),
    });
    await new Promise<void>((resolve) => server.once('listening', () => resolve()));
    const url = `ws://127.0.0.1:${(server.address() as { port: number }).port}`;
    const subscribes: unknown[] = [];
    let connection = 0;
    server.on('connection', (socket, request) => {
      connection += 1;
      expect(request.headers['sec-websocket-protocol']).toBe(JILTV_EVENTS_PROTOCOL);
      const own = connection;
      socket.on('message', (data) => {
        subscribes.push(JSON.parse(String(data)));
        socket.send(JSON.stringify(HELLO));
        socket.send(JSON.stringify(subscribed('1796070350699-0')));
        if (own === 1) {
          /* Big enough to be compressed. */
          socket.send(JSON.stringify({ ...looks('1796070350700-0', 'Alice'), pad: 'x'.repeat(2_000) }));
          setTimeout(() => socket.close(1001), 20);
        } else {
          socket.send(JSON.stringify(looks('1796070350701-0', 'bob')));
        }
      });
    });
    startJilTVLiveForTests({
      open: (_url, protocol) => openJilTVSocketWithWs(url, protocol),
      forget: (logins, id) => { forgotten.push({ logins, id }); },
      broadcast: (update) => { broadcasts.push(update); },
      connections: () => 1,
      random: () => 0,
    });
    await vi.waitFor(() => expect(forgotten).toHaveLength(2), { timeout: 5_000 });
    expect(forgotten).toEqual([
      { logins: ['alice'], id: '1796070350700-0' },
      { logins: ['bob'], id: '1796070350701-0' },
    ]);
    expect(subscribes).toEqual([
      { op: 'subscribe', topics: [{ t: 'cosmetics' }] },
      { op: 'subscribe', topics: [{ t: 'cosmetics', since: '1796070350700-0' }] },
    ]);
    stopJilTVLiveForTests();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });
});
