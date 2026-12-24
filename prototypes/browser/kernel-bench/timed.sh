#!/usr/bin/env bash
# The measured pass, for a quiet machine. No command runs much over 2 minutes
# and engines never overlap.   ./timed.sh [engine ...]   then   node report.mjs timed
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
PARTS=circle-loft,vase,guided-loft-shell,square-loft,drilled-block,gear-housing
bench() { node "$HERE/run.mjs" --label timed --engines "$@"; }
for engine in ${@:-node chromium firefox webkit webkitgtk}; do
  uptime
  bench "$engine" --phases render --variants mt,st --models $PARTS
  bench "$engine" --phases render --variants mt4,mt1 --models $PARTS --budget 500
  bench "$engine" --phases render --variants mt,st --models rc-car
  bench "$engine" --phases start --variants mt,mt1,st
  bench "$engine" --phases step --variants mt,st
  bench "$engine" --phases memory --variants mt,mt1,st
done
