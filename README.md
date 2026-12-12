# Copperline Pi Model Router (`route-ext`)

Cost- and policy-aware model routing plugin for `@earendil-works/pi-coding-agent` (`1.8.0`).

## Architecture
- **Spec**: [spec/00-constitution.md](spec/00-constitution.md), [spec/01-requirements.md](spec/01-requirements.md), [spec/02-architecture.md](spec/02-architecture.md)
- **Policy**: [policy/policy.yaml](policy/policy.yaml), [policy/prices.json](policy/prices.json)
- **Interim world & scenarios**: [interim/world/](interim/world/), [interim/scenarios/](interim/scenarios/), [interim/ADMISSION.md](interim/ADMISSION.md)

## Final submission documents
- [RESULTS.md](RESULTS.md): every held-out id for A, B and Best.
- [FAILURES.md](FAILURES.md): failure detectors and the Brier score.
- [CLAIMS.md](CLAIMS.md): what the evidence supports and does not, plus the model recommendation.
- [KNOWN_GAPS.md](KNOWN_GAPS.md): every known gap and confound.
- [MEMO.md](MEMO.md): recommendation to Copperline.
- [DESIGN.md](DESIGN.md): one-page architecture with diagram.
- [POLICY.md](POLICY.md): every policy rule in plain words.
- [spec/CHANGELOG.md](spec/CHANGELOG.md): every change after the interim, with reasons.

## Best config
| Setting | Value |
|---|---|
| Mode | `route` (`ROUTE_EXT_MODE=route`) |
| Engine | `rules` (`RulesEngine`, no LLM); set in `config/route-ext.yaml` (`engine:`) or `ROUTE_EXT_ENGINE` |
| Policy | `policy/policy.yaml` version 0.3.0, frozen at tag `policy-v0.3.0-frozen` |
| Plugin build | tag `route-ext-v0.3.1` (adds quota recovery T-16; policy unchanged) |
| Models | strong `google/gemini-4-hydrogen` (policy 0.4.0; `gemini-3.8-flash` in the 0.3.0 runs), cheap `openrouter/nvidia/nemotron-3.5-lightning:free` |
| Keys | `GEMINI_API_KEY_1..n`, `OPENROUTER_API_KEY_1..n` (free tier, used in turn) |
| Run caps (A, B and Best alike) | 30 model turns, 4 GB memory, 10 GB disk (Daytona) |
| CPUs | 4 for the Hydrogen A and Best runs (`HARBOR_CPUS=4`, speed only); B ran with the task default |

The baselines use the same plugin: A is `ROUTE_EXT_MODE=pin_strong` and B is `ROUTE_EXT_MODE=pin_cheap`. In pinned mode there is no engine and no gate, but the trace and receipt are the same.

## Setup
Copy `.env.example` to `.env` and fill in your keys. `.env` is in `.gitignore`, so it is never committed. Either use numbered keys (`GEMINI_API_KEY_1`, `GEMINI_API_KEY_2`, …; `OPENROUTER_API_KEY_1`, …) or a single `GEMINI_API_KEY` / `OPENROUTER_API_KEY`. For Harbor on Daytona, also set `DAYTONA_API_KEY`.

```bash
# Container with Pi 1.8.0 (see Dockerfile, VERSIONS.md)
docker build -t trp2-pi .
docker run -d --name trp2-pi-dev --env-file .env -v "$(pwd)":/workspace -w /workspace trp2-pi sleep infinity

# Tests and typecheck (72 tests)
docker exec trp2-pi-dev sh -c 'cd /workspace && npm install && npm test && npm run typecheck'

# Use the router interactively in Pi
docker exec -it trp2-pi-dev pi -e /workspace/src/index.ts --model router/auto
#   /route        explain the latest decisions
#   /route off    pin one model (routing off); /route on resumes
```

## Reproduce the held-out runs
Harbor 0.28.0 with Daytona (`uv tool install 'harbor[daytona]==0.28.0'`):

```bash
set -a; . ./.env; set +a
DS="swe-rebench/swe-rebench-leaderboard@sha256:ebe7444e313a0d8db94fa541139826eaebe2b0abcd4900c6f73e750494910dca"
HARBOR_ENV=daytona HARBOR_CONCURRENCY=1 HARBOR_CPUS=4 bash scripts/harbor_run.sh A    "$DS" heldout_ids.txt -y
HARBOR_ENV=daytona HARBOR_CONCURRENCY=1 bash scripts/harbor_run.sh B    "$DS" heldout_ids.txt -y
HARBOR_ENV=daytona HARBOR_CONCURRENCY=1 HARBOR_CPUS=4 bash scripts/harbor_run.sh BEST "$DS" heldout_ids.txt -y

# Tables, detectors and replay, computed from runs/
# Main results: A = A/2026-12-12__17-19-13 + A/2026-12-12__17-26-16, B = B/2026-12-12__13-22-27 + B/2026-12-12__15-55-21, Best = BEST/2026-12-12__17-50-43
python3 scripts/results_table.py runs/harbor/A/<job> runs/harbor/B/<job> runs/harbor/BEST/<job>
python3 scripts/detect_failures.py --config BEST runs/harbor/BEST/<job>/*/agent/route-ext/traces/*.jsonl
docker exec trp2-pi-dev sh -c 'cd /workspace && node scripts/replay.ts policy/policy.yaml runs/harbor/BEST/<job>/*/agent/route-ext/traces/*.jsonl'
```

**Where the output goes:** traces are in `runs/harbor/<config>/<job>/<task>/agent/route-ext/traces/*.jsonl` and receipts in `.../agent/route-ext/runs/*.receipt.json`.
