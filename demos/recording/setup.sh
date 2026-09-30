#!/usr/bin/env bash
# setup.sh: build the recording toolkit's state dir, $LANDFALL_DEMO_HOME (default ~/.landfall-demo).
# Idempotent: every step skips what is already there. Nothing here signs in, and nothing is installed
# outside $LANDFALL_DEMO_HOME except what `brew` installs when you run the printed commands yourself.
#
#   demos/recording/setup.sh            build what is missing, then check the prerequisites
#   demos/recording/setup.sh --check    only check
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)"
REPO="$(cd "$HERE/../.." && pwd -P)"
H="${LANDFALL_DEMO_HOME:-$HOME/.landfall-demo}"

need() { command -v "$1" >/dev/null 2>&1 || { echo "missing: $1 ($2)"; MISSING=1; }; }

if [[ ${1:-} != --check ]]; then
  mkdir -p "$H"/{out/casts,out/browser,run,profiles,cuts,vo} "$H/home2/.config/landfall"
  chmod 700 "$H" "$H/profiles" "$H/home2"

  # ptyserve/ptydrive: a plain venv with pyte (screen model) and wcwidth.
  if [[ ! -x $H/.venv/bin/python ]]; then
    python3 -m venv "$H/.venv"
    "$H/.venv/bin/python" -m pip install -q pyte==0.8.2 wcwidth==0.9.1
  fi

  # render_xterm.mjs: xterm.js, loaded into a headless page. Not a pnpm workspace package on purpose.
  if [[ ! -f $H/xt/node_modules/@xterm/xterm/lib/xterm.js ]]; then
    mkdir -p "$H/xt"
    (cd "$H/xt" && echo '{"name":"xt","private":true,"type":"module"}' >package.json &&
      npm install -s --no-audit --no-fund @xterm/xterm@6.0.0 @xterm/addon-webgl@0.19.0)
  fi

  # Narration: Kokoro TTS in its own venv (about 900 MB with torch). uv builds it fastest.
  if [[ ! -x $H/tts/bin/python ]]; then
    if command -v uv >/dev/null 2>&1; then
      uv venv -q --python 3.12 "$H/tts"
      VIRTUAL_ENV="$H/tts" uv pip install -q kokoro==0.9.4 misaki==0.9.4 soundfile==0.14.0 espeakng_loader==0.2.4 \
        https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl
    else
      python3.12 -m venv "$H/tts"
      "$H/tts/bin/python" -m pip install -q kokoro==0.9.4 misaki==0.9.4 soundfile==0.14.0 espeakng_loader==0.2.4 \
        https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl
    fi
  fi
fi

MISSING=0
need ffmpeg "brew install ffmpeg; this build has no drawtext, which is why captions are PNGs"
need node "the repo's node"
need claude "Claude Code, signed in as the operator"
need codex "Codex CLI, signed in; check its usage quota before a take"
need landfall "the landfall CLI at the repo's pinned version (external/landfall-cli)"
need aws "AWS CLI v2, for the sandbox shell seat"
[[ -f /opt/homebrew/share/espeak-ng-data/phontab ]] || { echo "missing: espeak-ng data (brew install espeak-ng); say_kokoro.py uses Homebrew's copy"; MISSING=1; }
# The tools take @playwright/test from PLAYWRIGHT_FROM, this checkout, or the main checkout, in that order.
PW=""
for d in "${PLAYWRIGHT_FROM:-}" "$REPO" "$HOME/WorkSpace/landfall"; do
  [[ -n $d && -d $d/node_modules/@playwright/test ]] && { PW=$d; break; }
done
[[ -n $PW ]] || { echo "missing: @playwright/test (pnpm install in the repo, or set PLAYWRIGHT_FROM to a checkout that has it)"; MISSING=1; }
[[ -d "/Applications/Google Chrome.app" ]] || { echo "missing: Google Chrome (browser_rec launches channel 'chrome')"; MISSING=1; }
[[ -f $H/home2/.config/landfall/credentials.json ]] ||
  echo "note: no pickjonathan CLI credentials yet; sign that identity in with XDG_CONFIG_HOME=$H/home2/.config landfall login"
for p in jhonny pickjonathan; do
  [[ -d $H/profiles/$p/Default ]] || echo "note: no browser profile for $p yet; start its seat headed and sign in by hand once (README, Setup)"
done
[[ $MISSING == 0 ]] && echo "ok: $H is ready" || { echo "fix the missing items above, then re-run"; exit 1; }
