// realtime.gateway.auth-middleware.spec.ts — 2026-09-13: authentication runs
// as a Socket.IO namespace middleware, so `socket.data` is the verified state
// BEFORE the socket is connected and before any message can be dispatched.
//
// The bug this pins: `handleConnection` is invoked after `connect`, and Nest
// does not hold messages while it awaits. A client that subscribes on
// `connect` (the web app, the CLI) raced the handshake's DB reads, found
// `client.data` still `{}`, and was refused with "Unknown workspace" — every
// browser in local dev lost realtime and silently fell back to polling.
import type { Namespace, Socket } from 'socket.io';
import { RealtimeGateway } from './realtime.gateway';

type Middleware = (socket: Socket, next: (err?: Error) => void) => void;

function makeGateway(): { gateway: RealtimeGateway; bind: jest.Mock } {
  const bind = jest.fn();
  const gateway = new RealtimeGateway(
    {} as never,
    {} as never,
    {} as never,
    { bind } as never,
    {} as never,
  );
  return { gateway, bind };
}

function captureMiddleware(gateway: RealtimeGateway): Middleware {
  let captured: Middleware | undefined;
  const server = { use: (fn: Middleware) => { captured = fn; } } as unknown as Namespace;
  gateway.afterInit(server);
  if (!captured) throw new Error('afterInit did not register a namespace middleware');
  return captured;
}

describe('RealtimeGateway — authentication as a namespace middleware', () => {
  it('sets socket.data to the verified state BEFORE calling next()', async () => {
    const { gateway, bind } = makeGateway();
    const state = { sub: 'user-1', email: 'a@b', slug: 'acme' };
    (gateway as unknown as { authenticate: (s: Socket) => Promise<unknown> }).authenticate = jest.fn(async () => state);
    const middleware = captureMiddleware(gateway);
    expect(bind).toHaveBeenCalledTimes(1);

    const socket = { data: {} } as unknown as Socket;
    const dataAtNext = await new Promise<unknown>((resolve) => {
      middleware(socket, (err) => resolve(err ?? socket.data));
    });
    expect(dataAtNext).toEqual(state);
    expect(socket.data).toEqual(state);
  });

  it('refuses the connection with one uniform message when authentication throws', async () => {
    const { gateway } = makeGateway();
    (gateway as unknown as { authenticate: (s: Socket) => Promise<unknown> }).authenticate = jest.fn(async () => {
      throw new Error('missing token or slug');
    });
    const middleware = captureMiddleware(gateway);
    const socket = { data: {} } as unknown as Socket;
    const err = await new Promise<Error | undefined>((resolve) => {
      middleware(socket, (e) => resolve(e));
    });
    expect(err?.message).toBe('authentication_failed');
    expect(socket.data).toEqual({});
  });

  it('handleConnection is a no-op for a socket the middleware already authenticated', async () => {
    const { gateway } = makeGateway();
    const authenticate = jest.fn();
    (gateway as unknown as { authenticate: (s: Socket) => Promise<unknown> }).authenticate = authenticate;
    const socket = { data: { sub: 'user-1', slug: 'acme' }, emit: jest.fn(), disconnect: jest.fn() } as unknown as Socket;
    await gateway.handleConnection(socket);
    expect(authenticate).not.toHaveBeenCalled();
    expect((socket as unknown as { disconnect: jest.Mock }).disconnect).not.toHaveBeenCalled();
  });

  it('a subscribe on a socket with empty data is refused as unauthenticated, never as an unknown workspace', async () => {
    const { gateway } = makeGateway();
    const emit = jest.fn();
    const socket = { data: {}, emit } as unknown as Socket;
    await (gateway as unknown as { onSubscribe: (c: Socket, p: unknown) => Promise<void> }).onSubscribe(socket, { incidentId: 'inc-1' });
    expect(emit).toHaveBeenCalledWith('error', { code: 'unauthorized', message: 'Not authenticated' });
  });
});
