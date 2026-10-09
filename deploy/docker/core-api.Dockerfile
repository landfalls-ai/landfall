# Multi-stage Dockerfile for the `core-api` NestJS service.
# Node 22 alpine base.

# ---- Stage 1: builder ----
FROM node:22-alpine AS builder
RUN corepack enable
WORKDIR /app

# Copy the whole repo so Nx has the full workspace graph available.
COPY . .

RUN pnpm install --frozen-lockfile

# Nx's background daemon doesn't work reliably in an ephemeral container (no persistent
# process/file-watching support) — disable it, Nx's own recommendation for CI/Docker.
ENV NX_DAEMON=false

# Prisma's client is generated code that the build depends on (imported by
# @landfall/persistence). pnpm blocks the install build script, so generate it
# explicitly, same as CI. No DB connection is made; DATABASE_URL is a placeholder
# to satisfy the datasource block.
ENV DATABASE_URL="postgresql://landfall:landfall@localhost:5432/landfall"
RUN pnpm nx run persistence:db:generate

# webpack.config.js's `generatePackageJson: true` emits a real, standalone
# package.json (+ pnpm-lock.yaml) alongside main.js, listing exactly the third-party
# packages the bundle actually externalizes, at their real resolved versions —
# including every transitive dependency pulled in through @landfall/* workspace libs
# (e.g. @opentelemetry/*, @prisma/client, @datadog/datadog-api-client). That solves the
# real problem cleanly: this pnpm workspace resolves each project's own dependencies
# through project-local symlinks into a shared virtual store (some even nested as
# *private* deps of another package, like tslib inside @nestjs/core's own folder) —
# copying or flattening any slice of that structure into a different final layout
# reliably breaks something. A generated, standalone package.json sidesteps all of it:
# the runtime stage below installs it fresh, exactly like any ordinary (non-monorepo)
# Node project.
RUN pnpm nx build core-api

# @landfall/diagnosis-agent is loaded at runtime by a native import(), not bundled (see the
# runtime stage), so it needs its OWN installed dependency tree: `pnpm deploy` writes the
# package plus a self-contained node_modules (zod v4, the Strands SDK paired with zod v4,
# @landfall/widget-catalog injected as a real copy) resolved from the workspace lockfile.
# It cannot share core-api's root node_modules, which pins zod v3 (#2199).
RUN pnpm --filter @landfall/diagnosis-agent deploy --prod --legacy --frozen-lockfile /app/dist/diagnosis-agent-runtime

# ---- Stage 2: runtime ----
FROM node:22-alpine AS runtime
RUN corepack enable
WORKDIR /app

ENV NODE_ENV=production

COPY --from=builder /app/dist/apps/core-api ./

# Strip @landfall/* ("workspace:*") entries: already bundled into main.js by webpack,
# not real installable packages, and `workspace:*` can't resolve outside an actual pnpm
# workspace (which this standalone runtime image intentionally isn't one).
RUN node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('package.json'));for(const k of Object.keys(p.dependencies))if(k.startsWith('@landfall/'))delete p.dependencies[k];fs.writeFileSync('package.json',JSON.stringify(p,null,2));"

RUN pnpm install --prod --no-frozen-lockfile

# pnpm blocks @prisma/client's own postinstall by default (see the Prisma generate note
# above) — this fresh install is a stock, ungenerated client. Regenerate it directly
# against this image's own node_modules using the freshly-installed `prisma` CLI.
# Unlike before (038), the schema + migrations directory are KEPT (not deleted after
# generate) — the entrypoint below needs them to run `prisma migrate deploy` at boot.
COPY --from=builder /app/libs/persistence/prisma ./prisma
RUN pnpm exec prisma generate --schema prisma/schema.prisma

# @landfall/diagnosis-agent is the ONE @landfall/* package that ISN'T bundled into
# main.js by webpack — esm-loader.ts deliberately loads it via a native runtime
# `import()` (not a static import) specifically so webpack/ts-node never rewrites it,
# since it's ESM-only. That means it must exist as a real, physical package under
# node_modules in this runtime image — the blanket @landfall/* strip above (correct
# for every OTHER workspace lib) would otherwise leave this one unresolvable at
# runtime ("Cannot find package '@landfall/diagnosis-agent'").
#
# It is copied WITH its own node_modules, built by `pnpm deploy` in the builder stage.
# It must not resolve its third-party deps from this image's root node_modules: that
# root pins zod v3 for core-api's own @modelcontextprotocol/sdk (#2199), while the
# engine and the Strands SDK it builds every tool with need zod v4 (`z.toJSONSchema`).
# Until 2026-09-29 this copied the raw libs/diagnosis-agent source, whose pnpm symlinks
# dangle outside the workspace; Node fell through to the root's zod v3 and every Beacon
# run and chat reply failed with "z.toJSONSchema is not a function". The deployed copy
# also carries @landfall/widget-catalog (tools.mjs and codegen.mjs import its
# src/widget-type-table.cjs), which replaces the separate widget-catalog copy #2244 added.
COPY --from=builder /app/dist/diagnosis-agent-runtime ./node_modules/@landfall/diagnosis-agent

# Fail the image build, not a live chat message, if the engine cannot answer from this
# tree: loads the engine the way esm-loader.ts does and runs one answerDirectedMessage()
# turn against the engine's scripted `memory` model (no network, no credentials).
COPY deploy/docker/verify-diagnosis-engine.mjs ./verify-diagnosis-engine.mjs
RUN node verify-diagnosis-engine.mjs

# Same idea for everything else the bundles load: every third-party import is external
# (webpack.config.js), so each require("<package>") in main.js and the three other
# entrypoints must resolve from this tree. Nx's generated package.json misses a package
# loaded any way it cannot see (wabt, 2026-09-29: every Beacon widget failed to build).
COPY deploy/docker/verify-runtime-requires.mjs ./verify-runtime-requires.mjs
RUN node verify-runtime-requires.mjs

# 038: apply pending migrations before the app starts — see entrypoint script for why
# this is safe to run unconditionally on every boot. `prisma` is a real (non-dev)
# dependency of @landfall/persistence, so it's already present in this image's
# node_modules via the `pnpm install --prod` above.
COPY deploy/docker/core-api-entrypoint.sh ./entrypoint.sh
RUN chmod +x ./entrypoint.sh

# core-api listens on port 3001
EXPOSE 3001

ENTRYPOINT ["./entrypoint.sh"]
