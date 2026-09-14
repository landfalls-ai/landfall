#!/bin/bash
# landfall-edge — the ONE stable command Landfall Edge puts on PATH
# (feature 20260905-104436-buzz-acp-integration, T019;
# specs/.../contracts/edge-buzz-attach.md §1).
#
# ⚠️ THIS EXISTS BECAUSE A THIRD PARTY NEEDS ONE STRING. Buzz Desktop's
# `buzz-acp` harness spawns whatever `agent_command_override` names, and an
# owner types that name into a form once. "landfall-edge" with args "acp" is
# something a human can type and read back; the real invocation —
# `ELECTRON_RUN_AS_NODE=1 "<app>/Contents/MacOS/Landfall Edge" "<app>/…/acp-agent.js"`
# — is neither, and it leaks the bundle layout into somebody else's config.
# The same shim addresses `mcp-serve`, which `daemon/acp/mcp-servers.ts`
# declared long before anything served it.
#
# ⚠️ IT IS A DISPATCHER, NOT A RUNTIME. It resolves the app bundle from its own
# location (symlink-safe: /usr/local/bin/landfall-edge -> this file inside the
# bundle), picks the entry script, and execs. Two env overrides exist for
# `nx serve`, where there is no bundle yet:
#   LANDFALL_EDGE_APP_ROOT  a directory containing dist/main/<entry>.js
#   LANDFALL_EDGE_NODE      a node binary to run it with (default: the bundle's
#                           Electron binary under ELECTRON_RUN_AS_NODE=1)
#
# ⚠️ EXIT 64 (EX_USAGE) ON ANYTHING IT DOES NOT KNOW. A harness that passes a
# wrong subcommand must see a loud, immediate failure — never a hung stdio
# pipe that looks like an agent thinking.
set -euo pipefail

usage() {
  cat >&2 <<'USAGE'
usage: landfall-edge <acp|mcp-serve|--version> [args...]
  acp         run Landfall Edge as an ACP agent (an ACP client spawns this)
  mcp-serve   serve Landfall's MCP tools over stdio (declared at session/new)
  --version   print the Landfall Edge version
USAGE
}

# Follow symlinks to the real script location without relying on GNU
# `readlink -f`, which macOS does not ship.
resolve_self() {
  local src="${BASH_SOURCE[0]}"
  while [ -h "$src" ]; do
    local dir
    dir="$(cd -P "$(dirname "$src")" && pwd)"
    src="$(readlink "$src")"
    [[ "$src" != /* ]] && src="$dir/$src"
  done
  cd -P "$(dirname "$src")" && pwd
}

SELF_DIR="$(resolve_self)"

# In the bundle this file lives at <app>/Contents/Resources/landfall-edge.sh,
# so the bundle root is two levels up. In the repo it lives at
# apps/edge/build/, and LANDFALL_EDGE_APP_ROOT must be set.
if [ -n "${LANDFALL_EDGE_APP_ROOT:-}" ]; then
  # The dev override is a PAIR: an app root without a node to run it with has
  # no binary to fall back to (there is no bundle around a checkout), so say so
  # in this script's own vocabulary rather than tripping `set -u` on APP_ROOT.
  if [ -z "${LANDFALL_EDGE_NODE:-}" ]; then
    echo "landfall-edge: LANDFALL_EDGE_APP_ROOT is set but LANDFALL_EDGE_NODE is not (set it to the node binary that runs dist/main)" >&2
    exit 69 # EX_UNAVAILABLE
  fi
  APP_ROOT="${LANDFALL_EDGE_APP_ROOT}"
  ENTRY_DIR="${LANDFALL_EDGE_APP_ROOT}/dist/main"
  VERSION_FILE="${LANDFALL_EDGE_APP_ROOT}/package.json"
else
  APP_ROOT="$(cd -P "${SELF_DIR}/../.." && pwd)"
  # `Resources/main/`: the whole dist/main tree, chunks included (see
  # electron-builder.yml's extraResources note).
  ENTRY_DIR="${APP_ROOT}/Contents/Resources/main"
  VERSION_FILE="${APP_ROOT}/Contents/Info.plist"
fi

run_entry() {
  local entry="$1"; shift
  local script="${ENTRY_DIR}/${entry}.js"
  if [ ! -f "${script}" ]; then
    echo "landfall-edge: ${script} is missing (is Landfall Edge installed, or is LANDFALL_EDGE_APP_ROOT built?)" >&2
    exit 69 # EX_UNAVAILABLE
  fi
  if [ -n "${LANDFALL_EDGE_NODE:-}" ]; then
    exec "${LANDFALL_EDGE_NODE}" "${script}" "$@"
  fi
  local binary="${APP_ROOT}/Contents/MacOS/Landfall Edge"
  if [ ! -x "${binary}" ]; then
    echo "landfall-edge: ${binary} is not executable" >&2
    exit 69
  fi
  ELECTRON_RUN_AS_NODE=1 exec "${binary}" "${script}" "$@"
}

print_version() {
  case "${VERSION_FILE}" in
    *.plist)
      /usr/bin/defaults read "${VERSION_FILE}" CFBundleShortVersionString 2>/dev/null || echo "unknown"
      ;;
    *)
      # A one-line, dependency-free read of "version" from package.json.
      grep -o '"version"[[:space:]]*:[[:space:]]*"[^"]*"' "${VERSION_FILE}" | head -1 | sed 's/.*"\([^"]*\)"$/\1/'
      ;;
  esac
}

case "${1:-}" in
  acp)       shift; run_entry acp-agent "$@" ;;
  mcp-serve) shift; run_entry mcp-serve "$@" ;;
  --version|-V|version) print_version ;;
  -h|--help|help) usage; exit 0 ;;
  *) usage; exit 64 ;;
esac
