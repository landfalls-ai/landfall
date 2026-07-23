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
RUN pnpm nx build sandbox-worker

# ---- Stage 2: runtime ----
FROM node:22-alpine AS runtime
RUN corepack enable
WORKDIR /app

ENV NODE_ENV=production

COPY --from=builder /app/dist/apps/sandbox-worker ./dist
COPY --from=builder /app/node_modules ./node_modules

# Run as the built-in non-root `node` user (least privilege).
USER node

# sandbox-worker listens on port 3005
EXPOSE 3005

CMD ["node", "dist/main.js"]
