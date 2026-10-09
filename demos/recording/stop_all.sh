#!/usr/bin/env bash
# stop_all.sh: stop every seat seats.sh started (graceful /quit first, so recordings are finalised),
# then TERM any that did not exit. Only PIDs recorded in $LANDFALL_DEMO_HOME/run/*.json whose command line is
# ptyserve.py or browser_rec.mjs are ever signalled; nothing is matched by process name.
exec "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd -P)/seats.sh" stop "$@"
