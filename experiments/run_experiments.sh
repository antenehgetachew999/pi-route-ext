#!/usr/bin/env bash
# Run E1-E4 against real providers. RUN INSIDE YOUR THROWAWAY CONTAINER with spend-capped keys.
# Prereqs: pi installed and pinned; provider API keys in env (see `pi auth --help`); python3.
# Required env:  EXP_MODEL_A=provider/id (strong)   EXP_MODEL_B=provider/id (cheap, other provider)
# Usage: bash experiments/run_experiments.sh e1|e2|e3|e4
# Note: the fixture dir has no AGENTS.md; do NOT run from this repo root, or Pi will load AGENTS.md into the prompt.
set -euo pipefail
: "${EXP_MODEL_A:?set EXP_MODEL_A=provider/id}"; : "${EXP_MODEL_B:?set EXP_MODEL_B=provider/id}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
FIX="${FIX:-/tmp/exp-fixture}"
[ -d "$FIX" ] || bash "$REPO/experiments/make_fixture.sh" "$FIX"
EXP="${1:?e1|e2|e3|e4}"
OUT="$REPO/interim/evidence/${EXP^^}"; mkdir -p "$OUT"
export EXP_LOG="$OUT/log.jsonl"; : > "$EXP_LOG"
PROMPT="$(cat "$FIX/prompt.txt")"
cd "$FIX"
case "$EXP" in
  e1) EXT=e1_setmodel.ts;      MODEL="$EXP_MODEL_A" ;;
  e2) EXT=e2_effort_cache.ts;  MODEL="exp/effort" ;;
  e3) EXT=e3_switch_cache.ts;  MODEL="exp/switch" ;;
  e4) EXT=e4_compaction.ts;    MODEL="$EXP_MODEL_A" ;;
  *) echo "unknown experiment"; exit 1 ;;
esac
pi -p --no-session --no-context-files -e "$REPO/experiments/$EXT" --model "$MODEL" "$PROMPT" | tee "$OUT/stdout.txt"
python3 "$REPO/experiments/analyze.py" "$EXP_LOG" | tee "$OUT/summary.txt"
echo "Now write 2-3 lines of conclusion in $OUT/CONCLUSION.md (what you saw, what it means for the design)."
