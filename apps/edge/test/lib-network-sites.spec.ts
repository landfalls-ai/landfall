// lib-network-sites.spec.ts — the transport seam's one structural guarantee
// (specs/20260914-090029-edge-desktop-parity, T006; contracts/transport-seam.md §1).
//
// The seam works because `libs/warroom-ui` reaches the network from exactly
// three places: the single `request()` in `api/client.ts`, the artifact blob
// download in `api/warroom.ts`, and the Socket.IO client in `useLiveRoom.ts`.
// Edge's transport replaces those three and nothing else. A fourth site added
// later — a `fetch(` in a new api module, a `WebSocket` in a hook — would
// silently bypass the daemon in Edge: blocked by the renderer's CSP, so the
// feature would simply not work, with no error naming why. This spec turns
// the count into a build failure with the file and line.
//
// Verified 2026-09-14 by the senior design review (finding 24): exactly these
// three, no `document.cookie`, `EventSource`, `sendBeacon` or runtime
// `import.meta.env` anywhere in the lib.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const LIB_SRC = resolve(__dirname, '..', '..', '..', 'libs', 'warroom-ui', 'src');

/** The three sanctioned sites, as `<relative path>` → the identifier that may
 * appear there. Line numbers deliberately not pinned: a comment added above a
 * site must not fail the build. */
const ALLOWED: ReadonlyArray<{ file: string; token: RegExp }> = [
  { file: 'api/client.ts', token: /\bfetch\(/ },
  { file: 'api/warroom.ts', token: /\bfetch\(/ },
  // Moved out of `useLiveRoom.ts` on 2026-09-14 (T024) so the socket client
  // loads through a dynamic `import()` only when the host supplies no
  // `transport`; the hook itself no longer names `io` at all.
  { file: 'warroom/hooks/socketIoRealtime.ts', token: /\bio\(/ },
];

/** What a network site looks like. `refetch`/`prefetch`/`fetchStatus` are
 * TanStack Query names, not requests. */
const NETWORK = /(?<![A-Za-z_$.])(fetch\(|new WebSocket\b|EventSource\(|XMLHttpRequest\b|sendBeacon\(|\bio\()/;

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return walk(full);
    return /\.(ts|tsx)$/.test(name) && !/\.(test|spec)\.tsx?$/.test(name) ? [full] : [];
  });
}

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('libs/warroom-ui network sites (transport-seam §1)', () => {
  const files = walk(LIB_SRC);

  it('finds the lib (the path is relative to apps/edge/test)', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('reaches the network from exactly the three sanctioned sites', () => {
    const hits: string[] = [];
    for (const file of files) {
      const rel = relative(LIB_SRC, file);
      const lines = stripComments(readFileSync(file, 'utf8')).split('\n');
      lines.forEach((line, i) => {
        if (!NETWORK.test(line)) return;
        const sanctioned = ALLOWED.some((a) => a.file === rel && a.token.test(line));
        if (!sanctioned) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
    expect(hits).toEqual([]);
  });

  it('still has all three sanctioned sites (the seam has somewhere to attach)', () => {
    for (const a of ALLOWED) {
      const source = stripComments(readFileSync(join(LIB_SRC, a.file), 'utf8'));
      expect(a.token.test(source)).toBe(true);
    }
  });

  it('never reads a cookie, a beacon, or build-time env at runtime', () => {
    const forbidden = /document\.cookie|navigator\.sendBeacon|import\.meta\.env/;
    const hits = files
      .map((f) => ({ rel: relative(LIB_SRC, f), src: stripComments(readFileSync(f, 'utf8')) }))
      .filter(({ src }) => forbidden.test(src))
      .map(({ rel }) => rel);
    expect(hits).toEqual([]);
  });
});

// `libs/org-ui` renders the panel's org pages through the same seam and has NO
// sanctioned site of its own: every read goes through warroom-ui's helpers
// (`fetchJson`, `fetchVoid`, `fetchResponse`). Found live 2026-10-18
// (specs/20261018-ui-overhaul/verification-edge-live.md): Home's guided-demo
// read was a bare `fetch` and the renderer's CSP refused it on every load, as
// were the SLO burn-rate and self-monitoring coverage reads.
const ORG_UI_SRC = resolve(__dirname, '..', '..', '..', 'libs', 'org-ui', 'src');

describe('libs/org-ui network sites (transport-seam §1)', () => {
  const files = walk(ORG_UI_SRC);

  it('finds the lib', () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it('never reaches the network itself', () => {
    const hits: string[] = [];
    for (const file of files) {
      const rel = relative(ORG_UI_SRC, file);
      stripComments(readFileSync(file, 'utf8'))
        .split('\n')
        .forEach((line, i) => {
          if (NETWORK.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
        });
    }
    expect(hits).toEqual([]);
  });
});
