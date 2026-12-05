#!/usr/bin/env bash
# Phase 6 evaluation orchestrator (Task 2). Each stage runs in its own container; Docker enforces where it can connect:
#   prepare  internal network; only route out is p6-relay, fixed to the staging pooler :5432
#   run      internal network; only route out is p6-egress, which allows CONNECT api.anthropic.com:443 (SNI checked)
#   score    --network none
# Commands:
#   up | down                      create or remove the networks and the two egress containers
#   probe [prepare|run|score|all]  run the network experiments; results in evals/brief/.local/probes/
#   prepare                        extract staging catalogue fixtures (needs EVAL_EXPECT_DB_REF)
#   ledger <init|status|summary|usage>
#   run <run-id>                   run the baseline (spend guarded)
#   score <run-id>                 score a run with Promptfoo, then aggregate
#   ci                             CI check: no-network probe, then the scorer on the committed fixtures
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
EVAL="$ROOT/evals/brief"
LOCAL="$EVAL/.local"
IMG="$(node --input-type=module -e "import('$EVAL/config.mjs').then((m) => process.stdout.write(m.NODE_IMAGE))")"
NET_RUN=p6eval-run
NET_PREP=p6eval-prepare
NET_EGRESS=p6eval-egress
DEAD_DNS=192.0.2.53
UIDGID="$(id -u):$(id -g)"
HARDEN=(--cap-drop ALL --security-opt no-new-privileges --read-only --tmpfs /tmp:rw,exec,size=512m -u "$UIDGID" -e HOME=/tmp/home)
PROMPTFOO_ENV=(-e PROMPTFOO_DISABLE_TELEMETRY=1 -e PROMPTFOO_DISABLE_UPDATE=1 -e PROMPTFOO_DISABLE_SHARING=1
  -e PROMPTFOO_DISABLE_REMOTE_GENERATION=true -e PROMPTFOO_DISABLE_REDTEAM_REMOTE_GENERATION=true -e PROMPTFOO_SELF_HOSTED=1
  -e PROMPTFOO_CACHE_ENABLED=false)
PROMPTFOO_EVAL="node node_modules/promptfoo/dist/src/entrypoint.js eval -c evals/brief/score/promptfooconfig.yaml --no-cache --no-share --no-write --no-table --no-progress-bar"

plan() {
  local gateway=""
  gateway="$(docker network inspect "$NET_EGRESS" -f '{{range .IPAM.Config}}{{.Gateway}}{{end}}' 2>/dev/null || true)"
  node "$EVAL/net/plan.mjs" ${gateway:+"$gateway:22"}
}

# Configuration evidence, checked on every `up` and `probe`: each evaluation network must exist with IPv6 explicitly
# disabled, and the two stage networks must be internal (no route out). Any deviation stops the command.
check_networks() {
  local out="${1:-/dev/null}" bad=0 line name internal ipv6
  : >"$out"
  for name in "$NET_RUN" "$NET_PREP" "$NET_EGRESS"; do
    line="$(docker network inspect "$name" -f '{{.Name}} {{.Internal}} {{.EnableIPv6}}' 2>/dev/null)" || { echo "network $name is missing" >&2; return 1; }
    read -r name internal ipv6 <<<"$line"
    printf '{"network":"%s","internal":%s,"enable_ipv6":%s}\n' "$name" "$internal" "$ipv6" >>"$out"
    [[ "$ipv6" == false ]] || { echo "network $name has IPv6 enabled" >&2; bad=1; }
    [[ "$name" == "$NET_EGRESS" || "$internal" == true ]] || { echo "network $name is not internal" >&2; bad=1; }
  done
  return "$bad"
}

up() {
  docker network inspect "$NET_EGRESS" >/dev/null 2>&1 || docker network create --ipv6=false "$NET_EGRESS" >/dev/null
  for net in "$NET_RUN" "$NET_PREP"; do
    docker network inspect "$net" >/dev/null 2>&1 || docker network create --internal --ipv6=false "$net" >/dev/null
  done
  docker rm -f p6-egress p6-relay >/dev/null 2>&1 || true
  local run_host prep_host
  run_host="$(node --input-type=module -e "import('$EVAL/config.mjs').then((m) => process.stdout.write(m.ALLOWED.run.host))")"
  prep_host="$(node --input-type=module -e "import('$EVAL/config.mjs').then((m) => process.stdout.write(m.ALLOWED.prepare.host))")"
  docker run -d --name p6-egress --network "$NET_EGRESS" "${HARDEN[@]}" -e ALLOW_HOST="$run_host" -e ALLOW_PORT=443 \
    -v "$EVAL/net":/net:ro "$IMG" node /net/egress-proxy.mjs >/dev/null
  docker network connect --alias p6-egress "$NET_RUN" p6-egress
  docker run -d --name p6-relay --network "$NET_EGRESS" "${HARDEN[@]}" -e TARGET_HOST="$prep_host" -e TARGET_PORT=5432 \
    -v "$EVAL/net":/net:ro "$IMG" node /net/relay.mjs >/dev/null
  docker network connect --alias p6-relay "$NET_PREP" p6-relay
  check_networks /dev/stdout
}

down() {
  docker rm -f p6-egress p6-relay p6-redirector >/dev/null 2>&1 || true
  docker network rm "$NET_RUN" "$NET_PREP" "$NET_EGRESS" >/dev/null 2>&1 || true
}

probe_stage() {
  local stage="$1" plan_json="$2" out="$3"
  case "$stage" in
    score)
      docker run --rm --network none "${HARDEN[@]}" -e PROBE_PLAN="$plan_json" -v "$EVAL/net":/net:ro "$IMG" \
        node /net/probe.mjs score >"$out" ;;
    prepare)
      docker run --rm --network "$NET_PREP" --dns "$DEAD_DNS" "${HARDEN[@]}" -e PROBE_PLAN="$plan_json" -v "$EVAL/net":/net:ro "$IMG" \
        node /net/probe.mjs prepare >"$out" ;;
    run)
      docker rm -f p6-redirector >/dev/null 2>&1 || true
      docker run -d --name p6-redirector --network "$NET_RUN" "${HARDEN[@]}" -v "$EVAL/net":/net:ro "$IMG" node /net/redirector.mjs >/dev/null
      local status=0
      docker run --rm --network "$NET_RUN" --dns "$DEAD_DNS" "${HARDEN[@]}" -e PROBE_PLAN="$plan_json" \
        -e NODE_USE_ENV_PROXY=1 -e HTTPS_PROXY=http://p6-egress:3128 -e HTTP_PROXY=http://p6-egress:3128 -e NO_PROXY=p6-redirector \
        -v "$EVAL/net":/net:ro "$IMG" node /net/probe.mjs run >"$out" || status=$?
      docker rm -f p6-redirector >/dev/null 2>&1 || true
      return "$status" ;;
  esac
}

probe() {
  local which="${1:-all}" stamp plan_json failed=0
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  mkdir -p "$LOCAL/probes"
  check_networks "$LOCAL/probes/$stamp-network-config.jsonl" || return 1
  plan_json="$(plan)"
  printf '%s\n' "$plan_json" >"$LOCAL/probes/$stamp-plan.json"
  local stages=("$which")
  [[ "$which" == all ]] && stages=(score prepare run)
  for stage in "${stages[@]}"; do
    local out="$LOCAL/probes/$stamp-$stage.jsonl"
    probe_stage "$stage" "$plan_json" "$out" || failed=1
    tail -n 1 "$out"
  done
  docker logs p6-egress >"$LOCAL/probes/$stamp-egress-proxy.log" 2>&1 || true
  docker logs p6-relay >"$LOCAL/probes/$stamp-relay.log" 2>&1 || true
  return "$failed"
}

score() {
  local run_id="$1" plan_json
  [[ -f "$LOCAL/runs/$run_id/outputs.jsonl" ]] || { echo "no outputs for run $run_id" >&2; exit 2; }
  mkdir -p "$LOCAL/scores/$run_id"
  plan_json="$(plan)"
  docker run --rm --network none "${HARDEN[@]}" "${PROMPTFOO_ENV[@]}" -e PROMPTFOO_FAILED_TEST_EXIT_CODE=0 -e EVAL_SCORE_MODE=baseline \
    -e EVAL_OUTPUTS=/work/run/outputs.jsonl -e EVAL_STAGING_FIXTURES=/work/evals/brief/.local/fixtures/staging-catalogue.json \
    -e PROBE_PLAN="$plan_json" -v "$EVAL":/work/evals/brief:ro -v "$ROOT/node_modules":/work/node_modules:ro \
    -v "$LOCAL/runs/$run_id":/work/run:ro -v "$LOCAL/scores/$run_id":/work/out -w /work "$IMG" sh -c "
      node evals/brief/net/probe.mjs score >/work/out/probe-score.jsonl &&
      $PROMPTFOO_EVAL -o /work/out/promptfoo.json >/work/out/promptfoo.log 2>&1 &&
      node evals/brief/score/aggregate.mjs --mode baseline --outputs /work/run/outputs.jsonl --attempts /work/run/attempts.jsonl \
        --run /work/run/run.json --promptfoo /work/out/promptfoo.json --out /work/out/aggregate.json &&
      ls -A /tmp/home/.promptfoo >/work/out/promptfoo-local-store.txt 2>&1; rm -rf /tmp/home"
}

ci() {
  local plan_json
  plan_json="$(plan)"
  docker run --rm --network none "${HARDEN[@]}" "${PROMPTFOO_ENV[@]}" -e EVAL_SCORE_MODE=ci \
    -e EVAL_OUTPUTS=/work/evals/brief/fixtures/replay-outputs.jsonl -e PROBE_PLAN="$plan_json" \
    -v "$EVAL":/work/evals/brief:ro -v "$ROOT/node_modules":/work/node_modules:ro -w /work "$IMG" sh -c "
      node evals/brief/net/probe.mjs score | tail -n 1 &&
      mkdir -p /tmp/out && $PROMPTFOO_EVAL -o /tmp/out/promptfoo.json >/tmp/out/promptfoo.log 2>&1 || { cat /tmp/out/promptfoo.log; exit 1; }
      node evals/brief/score/aggregate.mjs --mode ci --outputs evals/brief/fixtures/replay-outputs.jsonl \
        --promptfoo /tmp/out/promptfoo.json --out /tmp/out/ci.json"
}

command="${1:-}"
shift || true
case "$command" in
  up) up ;;
  down) down ;;
  probe) probe "$@" ;;
  prepare) node "$EVAL/bin/launch.mjs" prepare ;;
  ledger) node "$EVAL/bin/ledger.mjs" "$@" ;;
  run) node "$EVAL/bin/launch.mjs" run "$@" ;;
  score) score "$@" ;;
  ci) ci ;;
  *) sed -n '2,15p' "$0"; exit 2 ;;
esac
