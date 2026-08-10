# Contract: The Widened Structural Credential Guard

No HTTP route, event, or externally-consumed contract — this feature's only "interface" is the
guarantee the test itself makes to anyone reading or relying on it. Documented here as a contract
because other engineers (and future stories) depend on its behavior being stable and predictable.

## What the guard promises, after this story

1. **Coverage is default-on.** Any `.ts` file under `libs/` or `apps/` that is not inside
   `EXEMPT_PATHS` is scanned for the credential-access patterns in `data-model.md`. A new
   directory added later needs **no change to this file** to be covered.
2. **A `this.config.aws` / `this.config.awsClientConfig` read outside `EXEMPT_PATHS` fails the
   test.** This is the pattern issue #290 shipped; it is now caught at the same layer the existing
   `process.env` pattern already operates at.
3. **`EXEMPT_PATHS` is short, explicit, and commented.** Every entry states why it is legitimately
   process-wide. Growing this list is a visible, reviewable act — not silent.
4. **The existing three `describe` blocks (SC-002, SC-006, SC-021) are unchanged.** This story
   does not touch their patterns, their scope, or their assertions.
5. **The check requires no infrastructure.** Same as before — a pure static read of the source
   tree, runnable in any environment with the repo checked out.

## What the guard does NOT promise

- It does not prove a tenant credential is used *correctly* once resolved (that is issue #290's
  and future stories' concern) — only that the platform-wide identity is not read directly outside
  the exempt set.
- It does not catch a credential obtained through some entirely different mechanism this story's
  patterns don't anticipate (e.g., a brand-new SDK with its own env-var convention not named
  `AWS_*`/`DATADOG_*`) — extending the pattern list for a new provider is expected future
  maintenance, same as it always was for SC-013.
- It does not run against dependencies (`node_modules`) or generated/`dist` output — same
  exclusion the existing `sourceFiles()` walker already applies.

## Backward compatibility

Purely additive to the test file's assertions. No existing passing test's assertion changes in
meaning; the only externally-visible change is that a case that previously passed silently
(`this.config.aws` read outside the four telemetry directories) can now fail, which is the
intended, documented behavior change this story exists to make.
