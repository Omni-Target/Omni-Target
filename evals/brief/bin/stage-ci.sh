#!/bin/sh
# Phase 6 Task 2, the Verify check, run by `eval.sh ci` inside the --network none container (cwd /work, HOME /tmp/home).
# The no-network probe must pass; then Promptfoo scores the committed replay fixtures and the aggregate must find no
# failures. The first step that fails ends the check with that step's exit status, so a failed probe can never be
# reported as success. The probe's summary line is printed whether it passed or not. Cleanup always runs and never
# replaces the status.
set -eu
OUT="${CI_OUT:-/tmp/out}"
mkdir -p "$OUT"

cleanup() {
  status=$?
  case "$HOME" in /tmp/?*) rm -rf "$HOME" ;; esac
  exit "$status"
}
trap cleanup EXIT

status=0
node evals/brief/net/probe.mjs score >"$OUT/probe-score.jsonl" || status=$?
tail -n 1 "$OUT/probe-score.jsonl"
[ "$status" -eq 0 ] || exit "$status"

node node_modules/promptfoo/dist/src/entrypoint.js eval -c evals/brief/score/promptfooconfig.yaml \
  --no-cache --no-share --no-write --no-table --no-progress-bar -o "$OUT/promptfoo.json" >"$OUT/promptfoo.log" 2>&1 || status=$?
if [ "$status" -ne 0 ]; then
  cat "$OUT/promptfoo.log"
  exit "$status"
fi

node evals/brief/score/aggregate.mjs --mode ci --outputs evals/brief/fixtures/replay-outputs.jsonl \
  --promptfoo "$OUT/promptfoo.json" --out "$OUT/ci.json"
