// socket-io-bundle.spec.ts — the BUILT room socket can send a real frame.
//
// Found live 2026-10-18 (specs/20261018-ui-overhaul/verification-edge-live.md):
// Vite replaced `ws`'s optional `bufferutil` with an empty object, so the
// require inside ws's try/catch never threw and every masked frame of 48 bytes
// or more called `undefined`. A Socket.IO CONNECT carries the session token, so
// the daemon's room socket never connected and every room silently polled.
// Unit tests never saw it: they run the source against node_modules, where the
// require throws as ws expects. This runs the built `dist/main/socket-io.js`
// against a minimal WebSocket server and reads the client's first frame.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { join } from 'node:path';

const BUNDLE = join(__dirname, '..', 'dist', 'main', 'socket-io.js');
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';

/** A server text frame (unmasked, payload under 64 KiB). */
function textFrame(text: string): Buffer {
  const payload = Buffer.from(text, 'utf8');
  const header = payload.length < 126 ? Buffer.from([0x81, payload.length]) : Buffer.from([0x81, 126, payload.length >> 8, payload.length & 0xff]);
  return Buffer.concat([header, payload]);
}

/** The first complete client frame in `buf`, unmasked, or undefined. */
function readClientFrame(buf: Buffer): string | undefined {
  if (buf.length < 2) return undefined;
  let len = buf[1]! & 0x7f;
  let offset = 2;
  if (len === 126) {
    if (buf.length < 4) return undefined;
    len = buf.readUInt16BE(2);
    offset = 4;
  }
  const masked = (buf[1]! & 0x80) !== 0;
  const mask = masked ? buf.subarray(offset, offset + 4) : undefined;
  offset += masked ? 4 : 0;
  if (buf.length < offset + len) return undefined;
  const payload = Buffer.from(buf.subarray(offset, offset + len));
  if (mask) for (let i = 0; i < payload.length; i++) payload[i]! ^= mask[i % 4]!;
  return payload.toString('utf8');
}

const maybe = existsSync(BUNDLE) ? it : it.skip;

describe('the built socket-io bundle', () => {
  let server: Server | undefined;
  afterEach(() => server?.close());

  maybe('sends a Socket.IO CONNECT longer than 48 bytes (the size that broke)', async () => {
    const token = `t.${'x'.repeat(120)}`;
    const firstFrame = new Promise<string>((resolve, reject) => {
      server = createServer();
      server.on('upgrade', (req, socket: Socket) => {
        const accept = createHash('sha1').update(`${req.headers['sec-websocket-key']}${WS_GUID}`).digest('base64');
        socket.write(['HTTP/1.1 101 Switching Protocols', 'Upgrade: websocket', 'Connection: Upgrade', `Sec-WebSocket-Accept: ${accept}`, '', ''].join('\r\n'));
        socket.write(textFrame('0{"sid":"s1","upgrades":[],"pingInterval":25000,"pingTimeout":20000,"maxPayload":1000000}'));
        let buf = Buffer.alloc(0);
        socket.on('data', (chunk: Buffer) => {
          buf = Buffer.concat([buf, chunk]);
          const text = readClientFrame(buf);
          if (text !== undefined) resolve(text);
        });
        socket.on('error', reject);
      });
    });
    await new Promise<void>((r) => server!.listen(0, '127.0.0.1', r));
    const { port } = server!.address() as AddressInfo;

    // A child process, so the bundle runs exactly as the daemon loads it.
    const script = `
      const { socketIoFactory } = require(${JSON.stringify(BUNDLE)});
      const s = socketIoFactory({ url: 'http://127.0.0.1:${port}/realtime', token: ${JSON.stringify(token)}, slug: 'acme' });
      setTimeout(() => { s.disconnect(); process.exit(0); }, 3000);
    `;
    const child = spawn(process.execPath, ['-e', script], { stdio: 'ignore' });
    try {
      const text = await Promise.race([
        firstFrame,
        new Promise<string>((_, reject) => setTimeout(() => reject(new Error('the built client sent no frame')), 4000)),
      ]);
      expect(text.length).toBeGreaterThan(48);
      expect(text.startsWith('40/realtime,')).toBe(true);
      expect(text).toContain(token);
    } finally {
      child.kill();
    }
  });
});
