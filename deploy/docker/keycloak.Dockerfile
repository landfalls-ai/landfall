# Production Keycloak image for Fly: build an optimized (postgres) distribution
# and bake in the Landfall realm import. Build context = repo root.
FROM quay.io/keycloak/keycloak:26.0 AS builder
ENV KC_DB=postgres
ENV KC_HEALTH_ENABLED=true
RUN /opt/keycloak/bin/kc.sh build

FROM quay.io/keycloak/keycloak:26.0
COPY --from=builder /opt/keycloak/ /opt/keycloak/
# Realm import (the landfall realm + landfall-core / landfall-cli clients).
COPY deploy/docker/keycloak/landfall-realm.json /opt/keycloak/data/import/landfall-realm.json
# Entrypoint shim: derive KC_DB_URL / KC_DB_USERNAME / KC_DB_PASSWORD from the
# postgres:// URI that `fly postgres attach` provides (as KC_DB_URL_RAW).
COPY deploy/docker/keycloak/entrypoint.sh /opt/keycloak/entrypoint.sh
USER root
RUN chmod +x /opt/keycloak/entrypoint.sh
USER keycloak
ENTRYPOINT ["/opt/keycloak/entrypoint.sh"]
CMD ["start", "--optimized", "--import-realm"]
