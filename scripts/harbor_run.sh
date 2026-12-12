#!/usr/bin/env bash
# Run one config (A, B or BEST) of route-ext on a Harbor dataset, through the RouteExtPi adapter.
# Usage: bash scripts/harbor_run.sh <A|B|BEST> <dataset@version> [task-ids-file] [extra harbor args...]
#   A    = always strong (ROUTE_EXT_MODE=pin_strong)
#   B    = always cheap  (ROUTE_EXT_MODE=pin_cheap)
#   BEST = router        (ROUTE_EXT_MODE=route, engine from config/route-ext.yaml or ROUTE_EXT_ENGINE)
# --skip-credential-checks: Harbor does not know the virtual provider `router`; the adapter passes the real keys.
# Keys: export them in this shell (`set -a; . ./.env; set +a`): GEMINI_API_KEY_1..n and OPENROUTER_API_KEY_1..n
#   (rotated by the plugin, src/keys/pool.ts) or the single GEMINI_API_KEY / OPENROUTER_API_KEY.
# Caps (same for A, B and BEST): HARBOR_MAX_TURNS (30) model turns per task; on Daytona HARBOR_STORAGE_MB (10240)
#   and HARBOR_MEMORY_MB (4096, so two sandboxes fit Daytona's free 10 GB memory pool); HARBOR_CONCURRENCY (2).
# Environment: HARBOR_ENV=docker (default, local) or daytona (needs DAYTONA_API_KEY; `uv tool install 'harbor[daytona]==0.28.0'`).
#   Run A, B and BEST in the same environment so cost and latency are comparable.
# Tuning runs: set HARBOR_JOBS_DIR=runs/tuning/<CONFIG> so they never mix with held-out evidence (P6).
# Results: runs/harbor/<CONFIG>/<job>/<trial>/agent/route-ext/{traces,runs}/ plus Harbor's verifier output.
set -euo pipefail
CONFIG="${1:?A|B|BEST}"; DATASET="${2:?dataset@version}"; IDS="${3:-}"; shift $(( $# >= 3 ? 3 : 2 ))
case "$CONFIG" in
  A) MODE=pin_strong ;; B) MODE=pin_cheap ;; BEST) MODE=route ;;
  *) echo "config must be A, B or BEST"; exit 2 ;;
esac
has_key() { env | grep -qE "^$1(_[0-9]+)?=."; }
has_key GEMINI_API_KEY || { echo "export GEMINI_API_KEY or GEMINI_API_KEY_1.."; exit 2; }
has_key OPENROUTER_API_KEY || { echo "export OPENROUTER_API_KEY or OPENROUTER_API_KEY_1.."; exit 2; }
REPO="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO"
STORAGE_ARGS=()
if [ "${HARBOR_ENV:-docker}" = daytona ]; then
  : "${DAYTONA_API_KEY:?export DAYTONA_API_KEY}"
  # Tasks ask for 16 GB disk; Daytona's per-sandbox maximum is 10 GB. Same cap for A, B and BEST.
  STORAGE_ARGS=(--override-storage-mb "${HARBOR_STORAGE_MB:-10240}" --override-memory-mb "${HARBOR_MEMORY_MB:-4096}")
  [ -n "${HARBOR_CPUS:-}" ] && STORAGE_ARGS+=(--override-cpus "$HARBOR_CPUS")  # speed only; same for A, B, Best when set
fi
TASK_ARGS=()
if [ -n "$IDS" ]; then
  # Harbor matches full package names (org/name); ids files may list bare names, so add the dataset's org.
  ORG="${DATASET%%/*}"
  while read -r id; do
    [ -z "$id" ] && continue
    case "$id" in */*) ;; *) id="$ORG/$id" ;; esac
    TASK_ARGS+=(--include-task-name "$id")
  done < "$IDS"
fi
export ROUTE_EXT_MODE="$MODE"
PYTHONPATH="$REPO${PYTHONPATH:+:$PYTHONPATH}" harbor run \
  -d "$DATASET" \
  -e "${HARBOR_ENV:-docker}" \
  --agent-import-path harbor_adapter.route_ext_agent:RouteExtPi \
  -m router/auto \
  --skip-credential-checks \
  --ae "ROUTE_EXT_MODE=$MODE" \
  -n "${HARBOR_CONCURRENCY:-2}" \
  --ak "max_turns=${HARBOR_MAX_TURNS:-30}" \
  ${STORAGE_ARGS[@]+"${STORAGE_ARGS[@]}"} \
  --jobs-dir "${HARBOR_JOBS_DIR:-runs/harbor/$CONFIG}" \
  ${TASK_ARGS[@]+"${TASK_ARGS[@]}"} "$@"
