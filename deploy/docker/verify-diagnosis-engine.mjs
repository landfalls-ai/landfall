// Build-time guard for the core-api runtime image: can Beacon answer a chat message?
//
// Usage: node verify-diagnosis-engine.mjs [runtimeRoot]   (default: the current directory)
//
// The runtime root is the directory main.js and worker.main.js live in (/app in the image).
// From there this does what ChatReactionService.react() does through esm-loader.ts: load
// @landfall/diagnosis-agent, build a model, run one answerDirectedMessage() turn. The model is
// the engine's own scripted `memory` provider, so nothing leaves the build.
//
// Why (2026-09-29): core-api's generated runtime package.json pins zod v3 (#2199, so its own
// @modelcontextprotocol/sdk and zod-to-openapi load at boot), while the engine and the Strands
// SDK it builds every tool with need zod v4 (`z.toJSONSchema`). The image used to copy the
// engine's source in raw, with pnpm symlinks that do not resolve outside the workspace, so the
// engine fell through to core-api's root node_modules and got zod v3. Loading the engine threw
// "z.toJSONSchema is not a function", and every Beacon investigation and chat reply failed.
// Nothing short of running the engine inside the real runtime tree can see that, so the image
// build runs this and fails if the engine cannot answer.
import { createRequire } from 'node:module';
import { existsSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ENGINE = '@landfall/diagnosis-agent';

/** The zod a module at `fromFile` gets for a bare `zod` import, and whether it has toJSONSchema. */
function zodSeenFrom(fromFile) {
  const req = createRequire(fromFile);
  const zod = req('zod');
  const version = req('zod/package.json').version;
  return { version, hasToJSONSchema: typeof (zod.z ?? zod).toJSONSchema === 'function' };
}

/**
 * The directory Node's resolver would pick for `pkg` from `fromFile`. Walks the same
 * node_modules chain; `existsSync` follows symlinks, so a dangling pnpm link is skipped
 * exactly as Node skips it.
 */
function packageDirFrom(fromFile, pkg) {
  for (const base of createRequire(fromFile).resolve.paths(pkg) ?? []) {
    const manifest = join(base, pkg, 'package.json');
    if (existsSync(manifest)) return realpathSync(dirname(manifest));
  }
  throw new Error(`${pkg} does not resolve from ${fromFile}`);
}

export async function verifyDiagnosisEngine(runtimeRoot) {
  const anchor = join(resolve(runtimeRoot), 'main.js');
  const enginePath = createRequire(anchor).resolve(ENGINE);

  // The two scopes that call z.toJSONSchema on a Beacon turn: the engine's own tool schemas,
  // and the Strands SDK converting them. Both must be zod v4.
  const scopes = {};
  const check = (scope, fromFile) => {
    const seen = zodSeenFrom(fromFile);
    scopes[scope] = seen;
    if (!seen.hasToJSONSchema) {
      throw new Error(
        `${scope} resolves zod ${seen.version}, which has no toJSONSchema; the diagnosis engine needs zod v4. ` +
          `Install it with its own dependency closure (pnpm deploy), not against core-api's root node_modules.`,
      );
    }
  };
  check(ENGINE, enginePath);
  check('@strands-agents/sdk', join(packageDirFrom(enginePath, '@strands-agents/sdk'), 'package.json'));

  const engine = await import(pathToFileURL(enginePath).href);
  const model = engine.buildModel({ name: 'memory', modelId: 'scripted', maxTokens: 256 });
  const noop = () => {};
  const ports = { narrate: noop, finding: noop, widget: noop, hypothesis: noop, proposal: noop };
  const { text } = await engine.answerDirectedMessage(engine.SCENARIO.ctx, ports, {
    model,
    question: 'What changed right before the errors started?',
  });
  if (!text) throw new Error('answerDirectedMessage returned no text from the scripted model');
  return { scopes, text };
}

// realpath both sides: Node reports import.meta.url with symlinks resolved, and a guard that
// silently skips itself when launched through a symlinked path would pass every build.
const invokedDirectly = process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
if (invokedDirectly) {
  const root = process.argv[2] ?? process.cwd();
  verifyDiagnosisEngine(root).then(
    ({ scopes }) => {
      const seen = Object.entries(scopes).map(([s, z]) => `${s} -> zod ${z.version}`).join(', ');
      console.log(`diagnosis engine OK: answered a chat turn (${seen})`);
    },
    (err) => {
      console.error(`diagnosis engine check FAILED in ${resolve(root)}: ${err && err.message ? err.message : err}`);
      process.exit(1);
    },
  );
}
