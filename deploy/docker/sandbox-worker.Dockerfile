# Multi-stage Dockerfile for the `sandbox-worker` NestJS service (feature 003/010).
# Hosts the isolated WASM widget runtime; reads data ONLY via the read-only proxy.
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

# Prisma's client is generated code that the build depends on (imported transitively
# via @landfall/observability -> @landfall/persistence). pnpm blocks the install build
# script, so generate it explicitly, same as CI. No DB connection is made; DATABASE_URL
# is a placeholder to satisfy the datasource block.
ENV DATABASE_URL="postgresql://landfall:landfall@localhost:5432/landfall"
RUN pnpm nx run persistence:db:generate

# webpack.config.js's `generatePackageJson: true` emits a real, standalone
# package.json (+ pnpm-lock.yaml) alongside main.js, listing exactly the third-party
# packages the bundle actually externalizes, at their real resolved versions —
# including every transitive dependency pulled in through @landfall/* workspace libs.
# That solves the real problem cleanly: this pnpm workspace resolves each project's own
# dependencies through project-local symlinks into a shared virtual store (some even
# nested as *private* deps of another package, like tslib inside @nestjs/core's own
# folder) — copying or flattening any slice of that structure into a different final
# layout reliably breaks something. A generated, standalone package.json sidesteps all
# of it: the runtime stage below installs it fresh, exactly like any ordinary
# (non-monorepo) Node project.
RUN pnpm nx build sandbox-worker

# ---- Stage 2: runtime ----
FROM node:22-alpine AS runtime
RUN corepack enable
WORKDIR /app

ENV NODE_ENV=production

COPY --from=builder /app/dist/apps/sandbox-worker ./

# Strip @landfall/* ("workspace:*") entries: already bundled into main.js by webpack,
# not real installable packages, and `workspace:*` can't resolve outside an actual pnpm
# workspace (which this standalone runtime image intentionally isn't one).
RUN node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('package.json'));for(const k of Object.keys(p.dependencies))if(k.startsWith('@landfall/'))delete p.dependencies[k];fs.writeFileSync('package.json',JSON.stringify(p,null,2));"

RUN pnpm install --prod --no-frozen-lockfile

# pnpm blocks @prisma/client's own postinstall by default (see the Prisma generate note
# above) — this fresh install is a stock, ungenerated client. Regenerate it directly
# against this image's own node_modules using the freshly-installed `prisma` CLI.
COPY --from=builder /app/libs/persistence/prisma/schema.prisma ./schema.prisma
RUN pnpm exec prisma generate --schema schema.prisma && rm schema.prisma
# Fail the build, not the boot, when the bundle requires a package the install above left out
# (a workspace lib's dependency the app never declared: libphonenumber-js, 2026-10-18).
COPY deploy/docker/verify-runtime-requires.mjs ./verify-runtime-requires.mjs
RUN node verify-runtime-requires.mjs && rm verify-runtime-requires.mjs

# Run as the built-in non-root `node` user (least privilege).
RUN chown -R node:node /app
USER node

# sandbox-worker listens on port 3005
EXPOSE 3005

CMD ["node", "main.js"]
