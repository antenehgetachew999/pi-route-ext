#!/usr/bin/env bash
# E0: pin Pi, then verify the API names this spec relies on exist in YOUR installed version. Commit the output to interim/evidence/E0.txt
# Usage: PI_VERSION=1.8.0 bash experiments/e0_verify_api.sh
set -euo pipefail
PI_VERSION="${PI_VERSION:-latest}"
WORK="${WORK:-/tmp/pi-e0}"; rm -rf "$WORK"; mkdir -p "$WORK"; cd "$WORK"; npm init -y >/dev/null
npm install "@earendil-works/pi-coding-agent@${PI_VERSION}" --no-audit --no-fund >/dev/null
P=node_modules/@earendil-works/pi-coding-agent
echo "pi-coding-agent version: $(node -p "require('./$P/package.json').version")"; echo "node: $(node -v)"
for sym in registerVirtualModel setModel setThinkingLevel appendUsage cache_warming_decision session_before_compact session_compact before_provider_request agent_settled; do
  printf "%-28s" "$sym"; (grep -rl "$sym" "$P/dist" --include=*.d.ts | head -1) || echo MISSING
done
echo "--- Usage type"; grep -n "interface Usage" -A 12 node_modules/@earendil-works/pi-ai/dist/types.d.ts | head -16
echo "--- route signature"; grep -n "route(request" -B1 -A1 "$P/dist/core/virtual-models.d.ts" | head -6
