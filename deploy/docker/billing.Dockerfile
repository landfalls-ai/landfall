# Multi-stage Dockerfile for the `billing` NestJS service.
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

# webpack.config.js's `generatePackageJson: true` emits a real, standalone
# package.json (+ pnpm-lock.yaml) alongside main.js, listing exactly the third-party
# packages the bundle actually externalizes, at their real resolved versions. That
# solves the real problem cleanly: this pnpm workspace resolves each project's own
# dependencies through project-local symlinks into a shared virtual store — copying or
# flattening any slice of that structure into a different final layout reliably breaks
# something. A generated, standalone package.json sidesteps all of it: the runtime
# stage below installs it fresh, exactly like any ordinary (non-monorepo) Node project.
RUN pnpm nx build billing

# ---- Stage 2: runtime ----
FROM node:22-alpine AS runtime
RUN corepack enable
WORKDIR /app

ENV NODE_ENV=production

COPY --from=builder /app/dist/apps/billing ./

# Strip @landfall/* ("workspace:*") entries: already bundled into main.js by webpack,
# not real installable packages, and `workspace:*` can't resolve outside an actual pnpm
# workspace (which this standalone runtime image intentionally isn't one).
RUN node -e "const fs=require('fs');const p=JSON.parse(fs.readFileSync('package.json'));for(const k of Object.keys(p.dependencies||{}))if(k.startsWith('@landfall/'))delete p.dependencies[k];fs.writeFileSync('package.json',JSON.stringify(p,null,2));"

RUN pnpm install --prod --no-frozen-lockfile

# billing listens on port 3002
EXPOSE 3002

CMD ["node", "main.js"]
