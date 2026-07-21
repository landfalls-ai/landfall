# Multi-stage Dockerfile for the `billing` NestJS service.
# Node 22 alpine base.

# ---- Stage 1: builder ----
FROM node:22-alpine AS builder
RUN corepack enable
WORKDIR /app

# Copy the whole repo so Nx has the full workspace graph available.
COPY . .

RUN pnpm install --frozen-lockfile
RUN pnpm nx build billing

# ---- Stage 2: runtime ----
FROM node:22-alpine AS runtime
RUN corepack enable
WORKDIR /app

ENV NODE_ENV=production

# NOTE: Exact dist/node_modules paths (and whether we switch to `pnpm deploy`)
# are finalized when the `billing` build target is implemented (US1/Foundational).
COPY --from=builder /app/dist/apps/billing ./dist
COPY --from=builder /app/node_modules ./node_modules

# billing listens on port 3002
EXPOSE 3002

CMD ["node", "dist/main.js"]
