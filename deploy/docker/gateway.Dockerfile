# Multi-stage Dockerfile for the `gateway` NestJS service.
# Node 22 alpine base.

# ---- Stage 1: builder ----
FROM node:22-alpine AS builder
RUN corepack enable
WORKDIR /app

# Copy the whole repo so Nx has the full workspace graph available.
COPY . .

RUN pnpm install --frozen-lockfile
RUN pnpm nx build gateway

# ---- Stage 2: runtime ----
FROM node:22-alpine AS runtime
RUN corepack enable
WORKDIR /app

ENV NODE_ENV=production

# NOTE: Exact dist/node_modules paths (and whether we switch to `pnpm deploy`)
# are finalized when the `gateway` build target is implemented (US1/Foundational).
COPY --from=builder /app/dist/apps/gateway ./dist
COPY --from=builder /app/node_modules ./node_modules

# gateway listens on port 3000
EXPOSE 3000

CMD ["node", "dist/main.js"]
