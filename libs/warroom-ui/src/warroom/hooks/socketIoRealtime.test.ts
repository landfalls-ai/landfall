// socketIoRealtime.test.ts — the room's socket comes back after the gateway refuses it.
//
// The handshake used to carry the token from when the room opened. A tab open longer
// than the token's hour sent an expired one when the gateway restarted, the gateway's
// middleware refused it, and Socket.IO does not reconnect after a refusal: the room
// polled every query at its fallback rate until someone reloaded. Seen on
// app.landfalls.ai, 2026-09-29.
import { EventEmitter } from 'node:events';
import { __resetWarRoomHostForTests, configureWarRoomUi } from '../../host';

class FakeSocket extends EventEmitter {
  active = true;
  connect = jest.fn(() => this);
  disconnect = jest.fn(() => this);
}

const created: Array<{ socket: FakeSocket; opts: { auth: (cb: (d: object) => void) => void } }> = [];
jest.mock('socket.io-client', () => ({
  io: (_url: string, opts: { auth: (cb: (d: object) => void) => void }) => {
    const socket = new FakeSocket();
    created.push({ socket, opts });
    return socket;
  },
}));

// eslint-disable-next-line import/first
import { refusedReconnectDelayMs, socketIoRealtime } from './socketIoRealtime';

const ROUTES = {
  org: (s: string) => `/o/${s}`,
  warroom: (s: string, i: string) => `/o/${s}/incidents/${i}`,
  postmortem: (s: string, i: string) => `/o/${s}/incidents/${i}/postmortem`,
  comms: (s: string, i: string) => `/o/${s}/incidents/${i}/comms`,
  status: (s: string, i: string) => `/o/${s}/incidents/${i}/status`,
  context: (s: string, i: string) => `/o/${s}/incidents/${i}/context`,
};

let token = 'token-at-open';

beforeEach(() => {
  created.length = 0;
  token = 'token-at-open';
  jest.useFakeTimers();
  jest.spyOn(Math, 'random').mockReturnValue(0.5); // no jitter: delay = the base
  configureWarRoomUi({ apiBase: 'https://api.example.invalid', getAccessToken: () => token, href: ROUTES });
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
  __resetWarRoomHostForTests();
});

const handshake = (auth: (cb: (d: object) => void) => void): object => {
  let data: object = {};
  auth((d) => (data = d));
  return data;
};

describe('socketIoRealtime', () => {
  it('presents the token the host holds at each handshake, not the one from when the room opened', async () => {
    await socketIoRealtime({ slug: 'acme', incidentId: 'i1' });
    const { opts } = created[0]!;
    expect(handshake(opts.auth)).toEqual({ token: 'token-at-open', slug: 'acme' });
    token = 'token-after-refresh';
    expect(handshake(opts.auth)).toEqual({ token: 'token-after-refresh', slug: 'acme' });
  });

  it('reconnects after a refused handshake, backing off, and resets once connected', async () => {
    await socketIoRealtime({ slug: 'acme', incidentId: 'i1' });
    const { socket } = created[0]!;
    socket.active = false; // what Socket.IO does after its middleware refusal

    socket.emit('connect_error', new Error('authentication_failed'));
    jest.advanceTimersByTime(999);
    expect(socket.connect).not.toHaveBeenCalled();
    jest.advanceTimersByTime(1);
    expect(socket.connect).toHaveBeenCalledTimes(1);

    socket.emit('connect_error', new Error('authentication_failed'));
    jest.advanceTimersByTime(1_999);
    expect(socket.connect).toHaveBeenCalledTimes(1);
    jest.advanceTimersByTime(1);
    expect(socket.connect).toHaveBeenCalledTimes(2);

    socket.emit('connect');
    socket.emit('connect_error', new Error('authentication_failed'));
    jest.advanceTimersByTime(1_000);
    expect(socket.connect).toHaveBeenCalledTimes(3);
  });

  it('leaves an ordinary drop to Socket.IO\'s own reconnect', async () => {
    await socketIoRealtime({ slug: 'acme', incidentId: 'i1' });
    const { socket } = created[0]!;
    socket.active = true;
    socket.emit('connect_error', new Error('websocket error'));
    jest.advanceTimersByTime(60_000);
    expect(socket.connect).not.toHaveBeenCalled();
  });

  it('stops trying once the room closes', async () => {
    const conn = await socketIoRealtime({ slug: 'acme', incidentId: 'i1' });
    const { socket } = created[0]!;
    socket.active = false;
    socket.emit('connect_error', new Error('authentication_failed'));
    conn.close();
    jest.advanceTimersByTime(60_000);
    expect(socket.connect).not.toHaveBeenCalled();
  });
});

describe('refusedReconnectDelayMs', () => {
  it('doubles from 1 s to a 30 s ceiling, within 20% jitter', () => {
    expect(refusedReconnectDelayMs(0, () => 0.5)).toBe(1_000);
    expect(refusedReconnectDelayMs(3, () => 0.5)).toBe(8_000);
    expect(refusedReconnectDelayMs(10, () => 0.5)).toBe(30_000);
    expect(refusedReconnectDelayMs(0, () => 0)).toBeCloseTo(800);
    expect(refusedReconnectDelayMs(0, () => 1)).toBeCloseTo(1_200);
  });
});
