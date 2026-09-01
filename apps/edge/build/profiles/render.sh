#!/bin/bash
# render.sh — turn the two .mobileconfig TEMPLATES into deployable profiles.
#
# The templates in this directory carry placeholders (`__TEAM_ID__`,
# `__DESIGNATED_REQUIREMENT__`, `__PAYLOAD_UUID_*__`) because none of those
# values can exist in the repository:
#
#   * the Team Identifier does not exist yet at all (T001);
#   * the designated requirement can only be read off a SIGNED bundle;
#   * payload UUIDs must be unique per rendered profile — committing fixed ones
#     would mean two customers' MDMs pushing profiles that collide by UUID, and
#     the second one silently replacing the first.
#
# ⚠️ AND THE PLACEHOLDERS ARE THE SAFETY MECHANISM. A profile deployed with
# `__TEAM_ID__` still in it does not error: it matches no application, so managed
# login items quietly do not apply and PPPC quietly grants nothing. This script
# refuses rather than rendering a profile that would fail that way.
#
# Usage:
#   APPLE_TEAM_ID=ABCDE12345 \
#   APP_PATH="/Applications/Landfall Edge.app" \
#     apps/edge/build/profiles/render.sh out/
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
OUT="${1:-${HERE}/rendered}"

die() { echo "[render-profiles] ERROR: $*" >&2; exit 1; }

[ -n "${APPLE_TEAM_ID:-}" ] || die "APPLE_TEAM_ID is not set — blocked on T001 (Apple Developer Program enrollment)"
case "${APPLE_TEAM_ID}" in
  __*__) die "APPLE_TEAM_ID is still a placeholder" ;;
esac

APP_PATH="${APP_PATH:-/Applications/Landfall Edge.app}"
[ -d "${APP_PATH}" ] || die "no app bundle at ${APP_PATH}; the designated requirement can only be read from a signed bundle"

# `codesign -dr -` prints `designated => <requirement>`; the profile wants the
# requirement expression alone.
REQUIREMENT="$(codesign -dr - "${APP_PATH}" 2>&1 | sed -n 's/^designated => //p')"
[ -n "${REQUIREMENT}" ] || die "${APP_PATH} has no designated requirement — it is not signed (T001)"

mkdir -p "${OUT}"
for template in managed-login-items pppc; do
  sed \
    -e "s|__TEAM_ID__|${APPLE_TEAM_ID}|g" \
    -e "s|__DESIGNATED_REQUIREMENT__|${REQUIREMENT}|g" \
    -e "s|__PAYLOAD_UUID_INNER__|$(uuidgen)|g" \
    -e "s|__PAYLOAD_UUID_OUTER__|$(uuidgen)|g" \
    "${HERE}/${template}.mobileconfig" > "${OUT}/${template}.mobileconfig"

  # Refuse to emit a profile that still holds a placeholder. Belt and braces
  # against a template growing a new one that this script does not substitute.
  if grep -q '__[A-Z_]*__' "${OUT}/${template}.mobileconfig"; then
    die "${OUT}/${template}.mobileconfig still contains an unsubstituted placeholder"
  fi
  /usr/bin/plutil -lint "${OUT}/${template}.mobileconfig" >/dev/null || die "${template} is not a valid plist"
  echo "[render-profiles] wrote ${OUT}/${template}.mobileconfig"
done
