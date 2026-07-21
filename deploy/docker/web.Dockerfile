# Multi-stage Dockerfile for the `web` Vite frontend.

# ---- Stage 1: builder ----
FROM node:22-alpine AS builder
RUN corepack enable
WORKDIR /app

# Copy the whole repo so Nx has the full workspace graph available.
COPY . .

RUN pnpm install --frozen-lockfile
RUN pnpm nx build web

# ---- Stage 2: runtime (static assets served by nginx) ----
FROM nginx:alpine AS runtime

# NOTE: The built asset path is finalized in the web build task.
COPY --from=builder /app/dist/apps/web /usr/share/nginx/html

EXPOSE 80
