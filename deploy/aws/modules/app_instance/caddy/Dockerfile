# Custom Caddy build with the caddy-ratelimit plugin (not in the stock Caddy image) —
# research.md Decision 12: per-IP rate limiting as part of the baseline (free) tier of
# bot/traffic-abuse cost protection.
#
# Build + push (tasks.md T011):
#   docker build -t <ecr-repo-url>:latest deploy/aws/modules/app_instance/caddy
#   docker push <ecr-repo-url>:latest
# (the envs/*/main.tf null_resource wraps exactly this, keyed off this file's hash so it only
# rebuilds when the Dockerfile actually changes.)

FROM caddy:2-builder AS builder

RUN xcaddy build \
    --with github.com/mholt/caddy-ratelimit

FROM caddy:2-alpine

COPY --from=builder /usr/bin/caddy /usr/bin/caddy
