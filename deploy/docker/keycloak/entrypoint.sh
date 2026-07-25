#!/bin/sh
# Keycloak entrypoint shim. `fly postgres attach --variable-name KC_DB_URL_RAW`
# sets a libpq-style URI (postgres://user:pass@host:port/db). Keycloak wants the
# pieces split out, so translate them here — the credential never leaves the
# container. Falls back to whatever KC_DB_* are already set if RAW is absent.
set -e

if [ -n "${KC_DB_URL_RAW:-}" ]; then
  rest="${KC_DB_URL_RAW#*://}"        # user:pass@host:port/db?params
  creds="${rest%%@*}"                  # user:pass
  hostpath="${rest#*@}"                # host:port/db?params
  hostport="${hostpath%%/*}"           # host:port
  dbpart="${hostpath#*/}"              # db?params
  db="${dbpart%%\?*}"                  # db

  export KC_DB_USERNAME="${creds%%:*}"
  export KC_DB_PASSWORD="${creds#*:}"
  export KC_DB_URL="jdbc:postgresql://${hostport}/${db}"
fi

exec /opt/keycloak/bin/kc.sh "$@"
