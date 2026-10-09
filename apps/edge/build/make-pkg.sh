#!/bin/bash
# make-pkg.sh — the MDM installer, rolled by hand (T123; research.md R9).
#
# ⚠️ NOT electron-builder's `pkg` TARGET, AND THAT IS A DECISION RATHER THAN A
# PREFERENCE. Fleet distribution needs precise control of two things the builder
# target does not expose: the postinstall script, and the component plist's
# `BundleIsRelocatable=false` — without which the installer silently installs
# over a stray copy of the app elsewhere on disk (see build/component.plist for
# the full failure). plan.md struck an earlier line that said otherwise; this is
# the corrected path.
#
# The pipeline, and every step is load-bearing:
#
#   pkgbuild --component-plist   the payload, with relocation disabled
#   productbuild --distribution  the distribution wrapper every MDM expects
#   productsign                  Developer ID INSTALLER (a different certificate
#                                from the Application one that signed the .app)
#   notarytool submit --wait     Apple's check, on the finished package
#   stapler staple               so it validates on a machine with no network
#
# ⚠️ BLOCKED ON T001 AND HONEST ABOUT IT. This repository has no Apple Developer
# Program membership, no Team ID and no signing identity today. This script is
# written, reviewable and complete, and it HAS NEVER BEEN RUN END TO END. Every
# credential-dependent step below is guarded: without credentials it produces an
# UNSIGNED, UNNOTARIZED package and says so loudly. An unsigned package is useful
# for testing the payload, the component plist and the postinstall on a local
# machine; it CANNOT be deployed by `InstallEnterpriseApplication`, which
# requires a Developer-ID-Installer signature, and there is no `xattr` quarantine
# workaround for an MDM push the way there was for the Homebrew cask.
#
# Usage:
#   APPLE_INSTALLER_IDENTITY="Developer ID Installer: … (TEAMID)" \
#   APPLE_NOTARY_PROFILE=landfall-notary \
#     apps/edge/build/make-pkg.sh
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP_DIR="$(cd "${HERE}/.." && pwd)"

IDENTIFIER="ai.landfalls.edge"
APP_NAME="Landfall Edge.app"
BUILT_APP="${APP_DIR}/dist/package/mac/${APP_NAME}"
[ -d "${BUILT_APP}" ] || BUILT_APP="${APP_DIR}/dist/package/mac-arm64/${APP_NAME}"
[ -d "${BUILT_APP}" ] || BUILT_APP="${APP_DIR}/dist/package/mac-universal/${APP_NAME}"

OUT_DIR="${APP_DIR}/dist/pkg"
STAGE="${OUT_DIR}/root"
SCRIPTS="${OUT_DIR}/scripts"
COMPONENT_PKG="${OUT_DIR}/landfall-edge-component.pkg"
UNSIGNED_PKG="${OUT_DIR}/LandfallEdge-unsigned.pkg"
SIGNED_PKG="${OUT_DIR}/LandfallEdge.pkg"

VERSION="$(/usr/bin/plutil -extract version raw "${APP_DIR}/package.json" 2>/dev/null || node -p "require('${APP_DIR}/package.json').version")"

log() { echo "[make-pkg] $*"; }
die() { echo "[make-pkg] ERROR: $*" >&2; exit 1; }

# ---- Preconditions ---------------------------------------------------------
#
# Refuse rather than half-build. `assert-macos-runner.mjs` makes the same choice
# for the same reason: a package produced on Linux by tools that partly exist is
# an artifact somebody will try to ship.
[ "$(uname -s)" = "Darwin" ] || die "this script builds a macOS installer and must run on macOS"
[ -d "${BUILT_APP}" ] || die "no built app bundle found — run \`nx run edge:package:mac\` first (looked under ${APP_DIR}/dist/package)"

rm -rf "${OUT_DIR}"
mkdir -p "${STAGE}/Applications" "${STAGE}/Library/LaunchAgents" "${SCRIPTS}"

# ---- Payload ---------------------------------------------------------------
log "staging payload for ${IDENTIFIER} ${VERSION}"
cp -R "${BUILT_APP}" "${STAGE}/Applications/"
cp "${HERE}/ai.landfalls.edge.plist" "${STAGE}/Library/LaunchAgents/${IDENTIFIER}.plist"
chmod 644 "${STAGE}/Library/LaunchAgents/${IDENTIFIER}.plist"

# The symlink at /usr/local/bin is created by the postinstall rather than staged
# here on purpose: staging it would put it in the receipt's bill of materials
# pointing INTO the bundle, and `pkgutil --forget` semantics around a payload
# symlink whose target the same package also removes are not worth relying on.
# The uninstaller removes it explicitly.
cp "${HERE}/scripts/postinstall" "${SCRIPTS}/postinstall"
chmod 755 "${SCRIPTS}/postinstall"

# ---- pkgbuild: the component package ---------------------------------------
#
# `--component-plist` is the whole reason this is hand-rolled. See
# build/component.plist.
log "pkgbuild"
pkgbuild \
  --root "${STAGE}" \
  --component-plist "${HERE}/component.plist" \
  --scripts "${SCRIPTS}" \
  --identifier "${IDENTIFIER}" \
  --version "${VERSION}" \
  --install-location "/" \
  "${COMPONENT_PKG}"

# ---- productbuild: the distribution package --------------------------------
log "productbuild"
DIST="${OUT_DIR}/distribution.xml"
sed "s|version=\"0\"|version=\"${VERSION}\"|" "${HERE}/distribution.xml" > "${DIST}"
productbuild \
  --distribution "${DIST}" \
  --package-path "${OUT_DIR}" \
  "${UNSIGNED_PKG}"

# ---- productsign + notarize + staple ---------------------------------------
#
# ⚠️ TWO DIFFERENT CERTIFICATES. The .app is signed with **Developer ID
# Application** (electron-builder, APPLE_SIGNING_IDENTITY); the .pkg is signed
# with **Developer ID Installer**. They are issued separately, they are not
# interchangeable, and using the wrong one produces a package Gatekeeper rejects
# with a message that names neither.
if [ -z "${APPLE_INSTALLER_IDENTITY:-}" ]; then
  cp "${UNSIGNED_PKG}" "${SIGNED_PKG}"
  log "############################################################"
  log "UNSIGNED PACKAGE: ${SIGNED_PKG}"
  log "APPLE_INSTALLER_IDENTITY is not set. This package CANNOT be"
  log "deployed by an MDM — InstallEnterpriseApplication requires a"
  log "Developer-ID-Installer signature and there is no quarantine"
  log "workaround for an MDM push. Blocked on T001 (Apple Developer"
  log "Program organization enrollment)."
  log "############################################################"
  exit 0
fi

log "productsign"
productsign --sign "${APPLE_INSTALLER_IDENTITY}" "${UNSIGNED_PKG}" "${SIGNED_PKG}"
pkgutil --check-signature "${SIGNED_PKG}"

if [ -z "${APPLE_NOTARY_PROFILE:-}" ]; then
  log "APPLE_NOTARY_PROFILE is not set — SIGNED but NOT notarized. Gatekeeper will"
  log "refuse this package on any machine that did not build it."
  exit 0
fi

# ⚠️ `--wait`, ALWAYS. Notarization is asynchronous and a submission that is not
# waited on cannot be stapled — which produces a package that validates on the
# build machine (it has seen the ticket online) and fails on a customer's.
log "notarytool submit --wait"
xcrun notarytool submit "${SIGNED_PKG}" --keychain-profile "${APPLE_NOTARY_PROFILE}" --wait

# ⚠️ STAPLING IS NOT OPTIONAL FOR A FLEET. Without a stapled ticket Gatekeeper
# has to reach Apple to validate, and a responder laptop installing this on an
# aeroplane, on a locked-down network, or during the very outage Landfall is for,
# is exactly the machine that cannot.
log "stapler staple"
xcrun stapler staple "${SIGNED_PKG}"
xcrun stapler validate "${SIGNED_PKG}"

log "signed, notarized and stapled: ${SIGNED_PKG}"
