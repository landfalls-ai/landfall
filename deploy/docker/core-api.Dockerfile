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
# runtime ("Cannot find package '@landfall/diagnosis-agent'"). Its own third-party
# deps (@strands-agents/sdk, openai, zod) are already correctly captured in the
# generated package.json above and installed by `pnpm install --prod` — only the
# package's own plain-ESM source (no build step: package.json points straight at
# src/index.mjs) needs to be physically present.
COPY --from=builder /app/libs/diagnosis-agent ./node_modules/@landfall/diagnosis-agent

# @landfall/widget-catalog is a real dependency of @landfall/diagnosis-agent
# (tools.mjs imports its generated `src/widget-type-table.cjs` snapshot directly,
# a plain CommonJS file with no further requires) — but it's a workspace
# dependency of a package that ITSELF is never bundled by webpack (see above),
# so it needs the same physical-copy treatment, not just an entry in the
# generated package.json. Missing this produced a live "Cannot find package
# '@landfall/widget-catalog'" failure in ChatReactionService, silently falling
# back to a templated non-answer on every chat message (2026-09-17).
COPY --from=builder /app/libs/widget-catalog ./node_modules/@landfall/widget-catalog

# 038: apply pending migrations before the app starts — see entrypoint script for why
# this is safe to run unconditionally on every boot. `prisma` is a real (non-dev)
# dependency of @landfall/persistence, so it's already present in this image's
# node_modules via the `pnpm install --prod` above.
COPY deploy/docker/core-api-entrypoint.sh ./entrypoint.sh
RUN chmod +x ./entrypoint.sh

# core-api listens on port 3001
EXPOSE 3001

ENTRYPOINT ["./entrypoint.sh"]
