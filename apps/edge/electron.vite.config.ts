// electron-vite configuration for Landfall Edge.
//
// THREE build targets, matching plan.md's Project Structure and
// contracts/panel-daemon-ipc.md's process split:
//
//   main     -> src/panel/index.ts    the Electron main process's real entry
//                                     point; src/panel/main.ts is the testable
//                                     module it calls into (BrowserWindow
//                                     ({type:'panel', frame:false}), tray,
//                                     daemon supervision). T025.
//   preload  -> src/panel/preload.ts  the panel's context bridge. T025.
//   renderer -> src/panel/ui/         the thin shell over libs/warroom-ui. T053.
//
// The DAEMON is deliberately NOT one of these three. It is built as its own
// Node bundle and run under `ELECTRON_RUN_AS_NODE=1` on Electron's bundled
// Node, so a responder machine needs no Node runtime installed (T022). Its
// entry is declared here so `electron-vite build` emits it alongside the
// others, but it is never the `main` entry of the app bundle: the panel can
// quit or crash without touching the daemon's capture, mirror, control-plane
// connection or any live ACP pipe (FR-040, SC-012, asserted by T026).
//
// All eight entries now exist and `build` passes — it just isn't run in CI
// (`lint`, `typecheck` and `test` are, per T007), since `package:mac` is the
// only target that would consume `build`'s output for real, and that's
// tag-triggered-only per `release-edge.yml`'s macOS-runner-cost guardrail.

import { resolve } from 'node:path';
import { defineConfig } from 'electron-vite';
import react from '@vitejs/plugin-react';

const r = (...segments: string[]) => resolve(__dirname, ...segments);

export default defineConfig({
  main: {
    // The same transitive-resolution problem the renderer's aliases solve
    // (below), now on the daemon side (specs/20260914-090029-edge-desktop-
    // parity, T039): `daemon/attention.ts` imports `@landfall/vetting`, whose
    // `summary.ts` imports `@landfall/edge-consolidation`, which pnpm never
    // links into libs/vetting/node_modules — so Rollup fails to resolve it
    // from THAT file even though apps/edge itself depends on it. Each hop
    // gets an explicit alias, anchored so only the bare specifier matches.
    resolve: {
      alias: [
        { find: /^@landfall\/edge-consolidation$/, replacement: r('../../libs/edge-consolidation/src/index.ts') },
        { find: /^@landfall\/vetting$/, replacement: r('../../libs/vetting/src/index.ts') },
        { find: /^@landfall\/contracts$/, replacement: r('../../libs/contracts/src/index.ts') },
        { find: /^@landfall\/widget-catalog$/, replacement: r('../../libs/widget-catalog/src/index.ts') },
        { find: /^@landfall\/context-frame$/, replacement: r('../../libs/context-frame/src/index.ts') },
        { find: /^@landfall\/edge-redaction$/, replacement: r('../../libs/edge-redaction/src/index.ts') },
      ],
    },
    build: {
      outDir: 'dist/main',
      lib: {
        entry: {
          // The Electron main process — the panel's host. `index.ts`, not
          // `main.ts`: main.ts is the testable, side-effect-free module
          // (test/panel-window-options.spec.ts imports it directly); index.ts
          // is the thin real entry point that actually calls bootstrapPanel().
          // See index.ts's own header for why this can't be a
          // `require.main === module` guard inside main.ts instead.
          index: r('src/panel/index.ts'),
          // The headless daemon, bundled separately and launched with
          // ELECTRON_RUN_AS_NODE=1. Same output tree, different lifecycle.
          daemon: r('src/daemon/main.ts'),
          // `landfall-edge-uninstall` (T132). A THIRD entry rather than
          // something the daemon exposes, because of WHEN it runs: as root,
          // from an MDM script, at the moment Landfall Edge is being removed.
          // It must not need the app to be launchable, must not open the
          // Keychain-encrypted mirror, and must survive the daemon binary
          // already being gone. `electron-builder.yml` copies this output into
          // the bundle's Resources/, and the pkg's postinstall symlinks
          // /usr/local/bin/landfall-edge-uninstall at it.
          uninstall: r('src/uninstall/index.ts'),
          // The Full tier's process (T149). A FOURTH entry, for the same class
          // of reason `uninstall` is a third: in ACP the CLIENT spawns the AGENT
          // as a stdio subprocess, and Edge presents itself as an AGENT toward
          // the investigator's editor (`acp-extension.md` §0 Correction 1) — so
          // the EDITOR spawns this, not launchd and not the panel. It must also
          // start with the daemon ABSENT (FR-040/SC-012), which a separate entry
          // that imports no part of `daemon/main.ts` guarantees structurally.
          'acp-agent': r('src/acp-agent/main.ts'),
          // daemon/main.ts's LiveRoom construction lazily `require()`s this so
          // a daemon that never joins a room (and every spec driving the loop
          // through an injected factory) never pulls socket.io-client into the
          // process. A dynamic CJS `require()` with a relative path isn't
          // something Rollup traces the way it does a static import, so
          // without its own entry this file is simply absent from the build —
          // found by actually joining a room in the built app and hitting
          // `Cannot find module './control-plane/socket-io'`, not by any unit
          // test (they all inject a factory precisely to avoid this path).
          // Same fix shape as `daemon` above: a named sibling chunk in
          // `dist/main/`, found by main.ts's two-candidate require.
          'socket-io': r('src/daemon/control-plane/socket-io.ts'),
          // The capture hook bridge — a FIFTH entry, because of WHO runs it:
          // the investigator's HARNESS does, once per tool call, as a short-lived
          // process (`ELECTRON_RUN_AS_NODE=1 <app binary> hook-bridge.js …`, the
          // command `src/daemon/harness/install-hooks.ts` writes into
          // `.claude/settings.json`). It is not launchd's, not the panel's and
          // not the editor's, and it must start with the daemon possibly ABSENT
          // — FR-040/SC-012 again — so it imports no part of `daemon/main.ts`.
          // Same outDir as `daemon`, so the installed command can address it as
          // a sibling of `daemon.js`; `main.ts`'s `hookBridgeScript()` resolves
          // it with the same two-candidate shape `socket-io` uses.
          //
          // It needs NO `@landfall/*` import — it forwards the payload
          // uninterpreted and every contract-shaped decision stays in the
          // daemon — so `externalizeDeps.exclude` below is unchanged by it.
          'hook-bridge': r('src/daemon/capture/hook-bridge.ts'),
          // `landfall-edge mcp-serve` — a SIXTH entry (T019/T031, Buzz
          // integration). The Full tier declares this MCP server on every
          // `session/new` (`daemon/acp/mcp-servers.ts`), so the HARNESS spawns
          // it, once per session, with the daemon possibly absent. Shipped into
          // Resources/ by electron-builder.yml beside acp-agent.js so the
          // `landfall-edge` shim (build/landfall-edge.sh) can address both.
          'mcp-serve': r('src/mcp-serve/main.ts'),
          // `daemon/harness/buzz-host.ts` — an EIGHTH entry
          // (specs/20260914-090029-edge-desktop-parity, T009). `discover.ts`
          // reaches it through a lazy `require('./buzz-host')` to avoid an
          // import cycle, and a lazy require is invisible to the bundler: the
          // packaged daemon logged `Cannot find module './buzz-host'` on every
          // hosts poll, so the Buzz tile never rendered on a real install
          // (review finding 02, 2026-09-14). A named entry makes the chunk
          // exist under the name the require asks for.
          'buzz-host': r('src/daemon/harness/buzz-host.ts'),
        },
      },
      rollupOptions: {
        // node:sqlite is the primary local store (T027) and ships with the
        // runtime; bundling it is neither possible nor wanted. better-sqlite3
        // is externalised too so that IF it is ever adopted as the fallback it
        // resolves from node_modules rather than being inlined into a signed
        // bundle (see apps/edge/package.json's `landfall.storage` note).
        external: ['electron', 'node:sqlite', 'better-sqlite3'],
      },
      // electron-vite externalizes every `dependencies` entry in
      // apps/edge/package.json by default (`build.externalizeDeps ?? true`,
      // via its built-in `vite:externalize-deps` plugin) — including every
      // `@landfall/*` workspace lib. Left at that default, `daemon.js` (and
      // index.js, acp-agent.js, uninstall.js) end up with a live
      // `require("@landfall/contracts")` etc. that resolves, via the pnpm
      // symlink, to that package's package.json `main: "src/index.ts"` — raw
      // TypeScript, at a path a signed, MDM-deployed bundle does not ship and
      // a responder's machine has no toolchain to load. `exclude` here is
      // that plugin's own documented escape hatch: keep the runtime-only
      // externals above external, bundle everything this app actually ships
      // as source.
      //
      // Found by actually running the built daemon standalone
      // (`ELECTRON_RUN_AS_NODE=1 electron dist/main/daemon.js`), the way
      // launchd invokes it in production — not by lint/typecheck/test, which
      // all run against source and never surface this.
      externalizeDeps: {
        exclude: [
          '@landfall/contracts',
          '@landfall/edge-consolidation',
          '@landfall/edge-redaction',
          '@landfall/vetting',
          '@landfall/context-frame',
          // T093: bundled for the same reason; only ever required inside
          // `startUpdater`, which only a signed build reaches.
          'electron-updater',
          // T094 (found live 2026-09-14): the three runtime packages the
          // entries run OUTSIDE the asar need. `acp-agent.js` (Buzz's
          // `landfall-edge acp`) required `@agentclientprotocol/sdk` and
          // `mcp-serve.js` required `@modelcontextprotocol/sdk` by bare name,
          // and from `Contents/Resources/main/` Node's resolution never
          // reaches the asar's node_modules — both threw `Cannot find module`
          // on their first real run. `socket.io-client` is bundled for
          // consistency: `bundle-layout.spec.ts` asserts no shipped entry has
          // a bare require left at all.
          '@agentclientprotocol/sdk',
          '@modelcontextprotocol/sdk',
          // ...and the two the MCP SDK's compiled validators require at run
          // time by bare name (`ajv/dist/runtime/*`, `ajv-formats/dist/formats`).
          'ajv',
          'ajv-formats',
          'socket.io-client',
        ],
      },
    },
    // T093: the ONE compile-time fact the updater is gated on. Set by
    // release-edge.yml from its `can_sign` output; unset (false) everywhere
    // else, so a local or unsigned build has no updater code path live.
    define: {
      __EDGE_SIGNED__: JSON.stringify(process.env.EDGE_SIGNED === 'true'),
      // `ws` (inside the bundled socket.io-client) loads its optional native
      // helpers in a try/catch, but Vite replaces an uninstalled optional peer
      // dependency with an EMPTY OBJECT, so the require never throws and every
      // masked frame of 48 bytes or more called `undefined`. Each Socket.IO
      // CONNECT carries a token, so the daemon's room socket never connected
      // and every room fell back to polling (found live 2026-10-18,
      // specs/20261018-ui-overhaul/verification-edge-live.md;
      // test/socket-io-bundle.spec.ts sends a real frame through the built client).
      // These are ws's own documented switches for "use the JavaScript path".
      'process.env.WS_NO_BUFFER_UTIL': JSON.stringify('1'),
      'process.env.WS_NO_UTF_8_VALIDATE': JSON.stringify('1'),
    },
  },
  preload: {
    build: {
      outDir: 'dist/preload',
      lib: { entry: r('src/panel/preload.ts') },
      rollupOptions: { external: ['electron'] },
    },
  },
  renderer: {
    root: r('src/panel/ui'),
    plugins: [react()],
    resolve: {
      // The war-room surface is consumed FROM SOURCE, the way `apps/web`
      // consumes it (`@landfall/warroom-ui`'s package.json points `main` and
      // `types` at `src/index.ts` — it has no build step of its own). The alias
      // is here rather than left to node resolution so the renderer's Vite
      // compiles the lib's TSX with the same React plugin as the panel's own,
      // and so a single React instance is used: two copies in one tree are two
      // reconcilers and a set of hook errors that only appear at runtime.
      // ⚠️ ARRAY FORM, AND ORDER MATTERS. The object form does PREFIX
      // replacement, so a single `'@landfall/warroom-ui'` entry rewrites the
      // deep CSS imports too — `@landfall/warroom-ui/src/ds/base.css` became
      // `…/src/index.ts/src/ds/base.css` and the build died on `ENOTDIR`. The
      // subpath entry is listed FIRST because entries are matched in order, and
      // the bare specifier is anchored so it can only match itself.
      alias: [
        // No media transport in this renderer (CSP `connect-src 'none'`); see
        // the stub's header and `renderer-bundle.spec.ts`.
        { find: /^livekit-client$/, replacement: r('src/panel/ui/stubs/livekit-client.ts') },
        { find: '@landfall/warroom-ui/src', replacement: r('../../libs/warroom-ui/src') },
        { find: /^@landfall\/warroom-ui$/, replacement: r('../../libs/warroom-ui/src/index.ts') },
        // The organization-level surface (specs/20260914-090029-edge-desktop-
        // parity, T005): same two-entry shape as warroom-ui, for the same
        // ENOTDIR reason above — subpath first, anchored bare specifier second.
        { find: '@landfall/org-ui/src', replacement: r('../../libs/org-ui/src') },
        { find: /^@landfall\/org-ui$/, replacement: r('../../libs/org-ui/src/index.ts') },
        {
          find: /^@landfall\/edge-consolidation$/,
          replacement: r('../../libs/edge-consolidation/src/index.ts'),
        },
        // Reached transitively, not imported directly by the panel:
        // libs/warroom-ui/src/api/governance.ts (shared-context-governance)
        // imports @landfall/vetting, whose governance.ts imports
        // @landfall/contracts, whose dto/agent.ts + dto/dashboards.ts import
        // @landfall/widget-catalog. Everywhere else in the repo these resolve
        // via tsconfig.base.json's `paths` map; electron-vite's renderer is
        // plain Vite/Rollup with no tsconfig-paths plugin, so — same as
        // edge-consolidation above — each hop needs its own explicit alias or
        // Rollup fails to resolve it at build time (pnpm never symlinks these
        // into libs/vetting/node_modules since libs/vetting's package.json
        // doesn't list them as dependencies; only apps/edge's does).
        // widget-catalog is a leaf (no further @landfall/* imports), so this
        // closes the whole chain.
        {
          find: /^@landfall\/vetting$/,
          replacement: r('../../libs/vetting/src/index.ts'),
        },
        {
          find: /^@landfall\/contracts$/,
          replacement: r('../../libs/contracts/src/index.ts'),
        },
        {
          find: /^@landfall\/widget-catalog$/,
          replacement: r('../../libs/widget-catalog/src/index.ts'),
        },
      ],
      dedupe: ['react', 'react-dom', '@tanstack/react-query'],
    },
    build: {
      // ⚠️ ABSOLUTE. `root` above is `src/panel/ui`, and a RELATIVE `outDir` is
      // resolved against it — a bare `dist/renderer` climbed out of the app and
      // wrote the bundle to the repository root's `dist/`, which built
      // successfully and put the panel somewhere nothing packages from.
      outDir: r('dist/renderer'),
      rollupOptions: { input: r('src/panel/ui/index.html') },
    },
  },
});
