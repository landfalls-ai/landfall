import { validate } from './config.schema';
import type { AppConfig } from './config.schema';

/**
 * Hardening pass (issue #166): a shared helper for reading a boolean-flag key
 * from the shared zod schema at a point in the boot sequence where Nest's DI
 * container genuinely does not exist yet — a module's `static register():
 * DynamicModule` is evaluated while the module graph is being BUILT, before
 * any injector exists, so `AppConfigService` (which is `@Injectable()` and
 * constructor-injects `ConfigService`) cannot be constructed there. This is a
 * documented constraint in this codebase already (see `AppConfigService`'s
 * `voiceAudio` accessor docblock for an identical case), not an oversight.
 *
 * What IS reachable at that point is `libs/config`'s own exported `validate`
 * free function — it has no Nest dependency at all. Calling it directly still
 * delivers the real benefit over a raw `process.env.FOO === 'true'` compare:
 * the value is schema-validated (a malformed env fails the SAME way it would
 * anywhere else `validate()` runs) and the key name is typo-checked by
 * TypeScript (`keyof AppConfig`, not an arbitrary string).
 *
 * Deliberately NOT memoized: this codebase's established integration-test
 * convention mutates `process.env` before each `Test.createTestingModule()`
 * call (e.g. every `selfmon-*.integration-spec.ts` file), and Jest reuses one
 * worker process across many spec files — a cached `validate()` result would
 * silently serve the FIRST test file's environment to every later one sharing
 * that worker. Re-parsing the schema on each of the (at most three, at boot)
 * call sites is negligible cost; a stale cache here would be a correctness bug
 * in the exact test mechanism this feature's own spec.md commits to keeping.
 *
 * IMPORTANT ordering invariant this relies on (research.md's Senior Design
 * Review Corrections §6): `AppConfigModule.forRoot()` must be the FIRST entry
 * in `AppModule.imports` (it already is, in both `core-api` and
 * `sandbox-worker`). `ConfigModule.forRoot()` synchronously loads `.env` and
 * writes every validated key — including schema defaults — back into
 * `process.env` before its first `await`, which is what lets a plain
 * `process.env` read here see a *validated, defaulted* value even for a key
 * that was never set in the real environment. If `AppConfigModule.forRoot()`
 * ever moves later in the imports array, a `.env`-only flag value would stop
 * reaching this helper.
 */

/**
 * Read a boolean-style flag key (the house `z.string().default('false')`
 * pattern) from the schema-validated `process.env`, for use ONLY at
 * module-composition time (`static register()`), where `AppConfigService`
 * cannot be injected. Everywhere DI is available, use `AppConfigService`'s own
 * typed accessor instead.
 */
export function validatedFlag<K extends keyof AppConfig>(key: K): boolean {
  return validate(process.env)[key] === 'true';
}
