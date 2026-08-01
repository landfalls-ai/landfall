# Keycloak image for the DEDICATED AWS instance (deploy/aws/modules/keycloak).
#
# Distinct from deploy/docker/keycloak.Dockerfile, which targets Fly.io and the prod app
# instance's docker-compose. Two differences make sharing one file wrong rather than merely
# inconvenient:
#
#   1. THE ENTRYPOINT. The Fly image shells through entrypoint.sh to translate the
#      `postgres://` URI `fly postgres attach` hands it into KC_DB_URL/USERNAME/PASSWORD. Here
#      Terraform writes those three as SSM parameters directly, so that translation is not just
#      unnecessary — it would have to be taught to do nothing.
#   2. THE BUILD OPTIONS. Everything below that is a Keycloak BUILD-time option is baked in here
#      so the instance can run `start --optimized` and never perform the augmentation step at
#      boot. On a 1 GB box that step is the single most memory-hungry thing Keycloak does; see
#      the memory budget in deploy/aws/modules/keycloak/main.tf.
#
# Build platform: the instance is x86_64 (t3.micro — the standard free-tier allowance is
# t2/t3.micro, unlike the app instance's Graviton t4g). images.tf passes
# `--platform linux/amd64` explicitly, which matters because the operator builds on an ARM Mac
# and an arm64 image would fail at RUNTIME with `exec format error`, long after Terraform
# reported success.

# --platform on BOTH stages, not just the `docker build` flag: this instance is t3.micro (x86_64)
# while the operator's machine is Apple Silicon. Without it the builder stage resolves to the
# native arm64 image and `COPY --from=builder` then fails with "does not provide the specified
# platform" — the multi-stage cross-build trap.
FROM --platform=linux/amd64 quay.io/keycloak/keycloak:26.0 AS builder

# ---- Build-time options (must match the runtime env in the module's user_data) ----
# KC_DB                   postgres driver only; drops the other JDBC drivers from the image.
# KC_HTTP_RELATIVE_PATH   /auth — Caddy proxies https://<api host>/auth/* through WITHOUT
#                         striping the prefix (`handle`, not `handle_path`), so Keycloak must
#                         believe it lives under /auth or every URL it issues is wrong.
# KC_CACHE=local          single-node Infinispan; never starts JGroups. `start`'s default is the
#                         distributed `ispn` stack, which is pure overhead and real memory for
#                         one node.
# KC_HEALTH_ENABLED       cheap, and the only way to ask this container how it is.
# KC_METRICS_ENABLED      false — nothing scrapes it here, and it is not free.
# KC_FEATURES_DISABLED    everything the personnel realm does not use. Each disabled feature is
#                         classes not loaded and metaspace not spent.
ENV KC_DB=postgres
ENV KC_HTTP_RELATIVE_PATH=/auth
ENV KC_CACHE=local
ENV KC_HEALTH_ENABLED=true
ENV KC_METRICS_ENABLED=false
# NOTE: `declarative-user-profile` was here and is NOT a valid feature in Keycloak 26 —
# `kc.sh build` exits 2 and prints the valid set. The nearest real name is `declarative-ui`,
# which is a different thing (admin console UI), so it is simply dropped rather than renamed.
ENV KC_FEATURES_DISABLED=impersonation,kerberos,par,step-up-authentication,web-authn,recovery-codes,update-email,device-flow,ciba,client-secret-rotation,dynamic-scopes,token-exchange,admin-fine-grained-authz

RUN /opt/keycloak/bin/kc.sh build

FROM --platform=linux/amd64 quay.io/keycloak/keycloak:26.0
COPY --from=builder /opt/keycloak/ /opt/keycloak/

# The Landfall realm + landfall-core / landfall-cli clients — the SAME realm definition the Fly
# and prod images import, so a personnel account behaves identically wherever Keycloak runs.
COPY deploy/docker/keycloak/landfall-realm.json /opt/keycloak/data/import/landfall-realm.json

# `--optimized` asserts the augmentation above already happened; Keycloak refuses to re-run it
# and starts straight into serving. `--import-realm` is idempotent — an already-present realm is
# skipped, so this is safe on every restart, not only the first.
ENTRYPOINT ["/opt/keycloak/bin/kc.sh"]
CMD ["start", "--optimized", "--import-realm"]
