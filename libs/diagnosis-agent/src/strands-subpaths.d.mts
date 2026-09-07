// strands-subpaths.d.mts — pluggable-core T062 (research.md R14). The lib is
// type-checked (checkJs) under the monorepo's `moduleResolution: node`, which
// predates package `exports` maps and so cannot see `@strands-agents/sdk`'s
// `./models/*` subpath entries that model.mjs imports at runtime. These ambient
// declarations point each subpath at the very `dist` file the package's own
// `exports` map resolves it to, so the type-checker and Node agree. Type-only:
// nothing here is loaded at runtime, and it must be updated if the SDK moves
// those files (the build then fails loudly rather than silently typing `any`).
declare module '@strands-agents/sdk/models/openai' {
  export * from '@strands-agents/sdk/dist/src/models/openai/index';
}
declare module '@strands-agents/sdk/models/bedrock' {
  export * from '@strands-agents/sdk/dist/src/models/bedrock';
}
declare module '@strands-agents/sdk/models/anthropic' {
  export * from '@strands-agents/sdk/dist/src/models/anthropic';
}
