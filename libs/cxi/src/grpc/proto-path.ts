// proto-path.ts — one resolution helper for cxi.proto's filesystem path
// (data-model.md, closing gap M2 an Opus review found: the first draft named
// no story at all for how @grpc/proto-loader would find the file at runtime).
//
// Two real callers need this, with two different `__dirname` shapes:
//   - a ts-node-run source file (Jest, or apps/core-api/test/integration's
//     cxi-grpc-server-process.ts spawning cxi-grpc-server.main.ts directly via
//     ts-node/register) — __dirname is libs/cxi/src/grpc, three levels above
//     libs/cxi/proto/cxi.proto.
//   - a future webpack-bundled production build (T021 — not exercised by this
//     feature's own Testcontainers verification, which uses the ts-node path
//     above) — __dirname would be the bundle's own output directory, which
//     will need the .proto file copied alongside it as a build asset. That
//     copy step is T021's job, not this function's; this function only ever
//     resolves relative to ITS OWN location, so once the asset is copied to
//     the same relative position the bundle occupies, this keeps working
//     unchanged.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/** Absolute path to cxi.proto, resolved relative to this module's own location. */
export function resolveCxiProtoPath(): string {
  const candidate = resolve(__dirname, '..', '..', 'proto', 'cxi.proto');
  if (!existsSync(candidate)) {
    throw new Error(
      `cxi.proto not found at ${candidate} — resolveCxiProtoPath() assumes it is running from ` +
        `libs/cxi/src/grpc (ts-node/Jest) or a build output that mirrors that same relative layout.`,
    );
  }
  return candidate;
}
