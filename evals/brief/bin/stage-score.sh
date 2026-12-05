#!/bin/sh
# Phase 6 Task 2, score stage, run by `eval.sh score` inside the --network none container (cwd /work, HOME /tmp/home).
# Steps: the no-network probe, Promptfoo over the run's outputs, then the aggregate. The first step that fails ends the
# stage with that step's exit status. Cleanup (recording, then deleting, Promptfoo's local store) always runs and never
# replaces that status.
set -eu
OUT="${SCORE_OUT:-/work/out}"

cleanup() {
  status=$?
  ls -A "$HOME/.promptfoo" >"$OUT/promptfoo-local-store.txt" 2>&1 || true
  case "$HOME" in /tmp/?*) rm -rf "$HOME" ;; esac
  exit "$status"
}
trap cleanup EXIT

node evals/brief/net/probe.mjs score >"$OUT/probe-score.jsonl"
node node_modules/promptfoo/dist/src/entrypoint.js eval -c evals/brief/score/promptfooconfig.yaml \
  --no-cache --no-share --no-write --no-table --no-progress-bar -o "$OUT/promptfoo.json" >"$OUT/promptfoo.log" 2>&1
node evals/brief/score/aggregate.mjs --mode baseline --outputs /work/run/outputs.jsonl --attempts /work/run/attempts.jsonl \
  --run /work/run/run.json --promptfoo "$OUT/promptfoo.json" --out "$OUT/aggregate.json"
