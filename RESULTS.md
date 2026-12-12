# RESULTS: held-out SWE-rebench tasks, configs A, B and Best

The held-out ids are those in [HELDOUT.md](HELDOUT.md), all 5 of them, and only those. Each config ran once per id. Tuning runs are not reported here.

**Where every number comes from:**
- `python3 scripts/results_figures.py A=runs/harbor/A/2026-12-12__17-19-13 A=runs/harbor/A/2026-12-12__17-26-16 B=runs/harbor/B/2026-12-12__13-22-27 B=runs/harbor/B/2026-12-12__15-55-21 BEST=runs/harbor/BEST/2026-12-12__17-50-43`, saved as `runs/analysis/figures.json`;
- `scripts/results_table.py`, saved as `runs/analysis/heldout_rows.json`, for tests and call counts.

## Configurations

| Config | What runs | Model(s) | Effort | Policy |
|---|---|---|---|---|
| A | Pi pinned to the strongest model in the pool | `google/gemini-4-hydrogen` | default (medium) | 0.4.0 (`policy-v0.4.0-frozen`) |
| B | Pi pinned to the cheapest model in the pool | `openrouter/nvidia/nemotron-3.5-lightning:free` | default (medium) | 0.3.0; B never calls the strong model, the only thing 0.3.0 and 0.4.0 differ in |
| Best | Pi with route-ext, rules engine (no LLM) | Hydrogen and Nemotron | set per decision | 0.4.0 |

**Same for all three:**
- Pi 1.8.0, route-ext plugin, Harbor 0.28.0 on Daytona.
- Dataset `swe-rebench/swe-rebench-leaderboard@sha256:ebe7444e…910dca`.
- Caps: 30 model turns per task, 4 GB memory, 10 GB disk.
- A and Best ran on 4 CPUs, B on the task default; this affects sandbox speed only.

## Column meanings
- **Passed:** Harbor verifier reward = 1.
- **Tests:** the verifier's pytest count (passed / passed + failed).
- **Tokens:** cached input / uncached input / output, as reported by the provider. Uncached input includes cache writes.
- **Cost at prices paid:** every key is a free-tier key, so cached input, uncached input and output each cost $0.
- **Cost at reference prices:** the same split at published prices checked 2026-12-12 (`policy/prices.json`):
  - Hydrogen: input $1.50, cache read $0.075, output $7.50 per M tokens;
  - Nemotron (paid listing): input $0.05, cache read $0.005, output $0.16 per M tokens.
- **Cache hit:** cached input / all input.
- **Median latency:** per LLM call that returned 200.
- **Wall-clock:** Harbor trial start to finish (setup + agent + tests), with the agent's own time in brackets.
- **Switches:** decisions where the physical model changed.
- **OK/calls:** calls that returned 200, out of all routed calls. Failed calls (429, 503) also use one of the 30 turns.

## The table

| Held-out id | Config | Passed | Tests | Tokens: cached / uncached / output | Cost at prices paid: cached / uncached / output | Cost at reference prices: cached / uncached / output = total | Cache hit | Median latency ms | Wall-clock s (agent s) | Switches | OK/calls | Run (under `runs/harbor/`) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| nesquena__hermes-webui-330_interface | A | no | 4/8 | 695,312 / 90,022 / 6,815 | $0 / $0 / $0 | $0.0521 / $0.1350 / $0.0511 = $0.2383 | 0.885 | 1,941 | 151 (106) | 0 | 27/30 | `A/2026-12-12__17-19-13/nesquena__hermes-webui-330_inter__6AqJgEy` |
| nesquena__hermes-webui-330_interface | B | no | 3/8 | 1,417,152 / 102,201 / 16,843 | $0 / $0 / $0 | $0.0071 / $0.0051 / $0.0027 = $0.0149 | 0.933 | 1,162 | 231 (169) | 0 | 31/31 | `B/2026-12-12__13-22-27/nesquena__hermes-webui-330_inter__qBDr3Bc` |
| nesquena__hermes-webui-330_interface | Best | no | 4/8 | 658,346 / 88,520 / 1,964 | $0 / $0 / $0 | $0.0494 / $0.1328 / $0.0147 = $0.1969 | 0.881 | 1,784 | 142 (99) | 0 | 23/31 | `BEST/2026-12-12__17-50-43/nesquena__hermes-webui-330_inter__iLHcPMS` |
| pyinfra-dev__pyinfra-1679_interface | A | no | 10/13 | 295,842 / 111,497 / 18,690 | $0 / $0 / $0 | $0.0222 / $0.1672 / $0.1402 = $0.3296 | 0.726 | 3,224 | 222 (183) | 0 | 25/30 | `A/2026-12-12__17-26-16/pyinfra-dev__pyinfra-1679_interf__vorar3D` |
| pyinfra-dev__pyinfra-1679_interface | B | no | 10/13 | 411,840 / 51,994 / 11,739 | $0 / $0 / $0 | $0.0021 / $0.0026 / $0.0019 = $0.0065 | 0.888 | 1,834 | 281 (127) | 0 | 31/31 | `B/2026-12-12__13-22-27/pyinfra-dev__pyinfra-1679_interf__tcCwjkr` |
| pyinfra-dev__pyinfra-1679_interface | Best | no | 10/13 | 387,435 / 158,318 / 13,003 | $0 / $0 / $0 | $0.0245 / $0.1850 / $0.0886 = $0.2981 | 0.710 | 4,104 | 239 (196) | 1 | 27/31 | `BEST/2026-12-12__17-50-43/pyinfra-dev__pyinfra-1679_interf__WKLMY3j` |
| copier-org__copier-2646 | A | no | 6/7 | 258,926 / 125,921 / 13,472 | $0 / $0 / $0 | $0.0194 / $0.1889 / $0.1010 = $0.3093 | 0.673 | 2,674 | 205 (152) | 0 | 28/31 | `A/2026-12-12__17-26-16/copier-org__copier-2646__HgbWSSQ` |
| copier-org__copier-2646 | B | no | 6/7 | 257,664 / 46,306 / 3,716 | $0 / $0 / $0 | $0.0013 / $0.0023 / $0.0006 = $0.0042 | 0.848 | 912 | 200 (53) | 0 | 31/31 | `B/2026-12-12__13-22-27/copier-org__copier-2646__f2VsEiD` |
| copier-org__copier-2646 | Best | no | 6/7 | 944,450 / 199,510 / 26,508 | $0 / $0 / $0 | $0.0639 / $0.2235 / $0.1695 = $0.4568 | 0.826 | 2,611 | 277 (217) | 1 | 27/31 | `BEST/2026-12-12__17-50-43/copier-org__copier-2646__ogb25Wt` |
| olofk__fusesoc-776_interface | A | no | 14/15 | 270,219 / 90,511 / 7,829 | $0 / $0 / $0 | $0.0203 / $0.1358 / $0.0587 = $0.2147 | 0.749 | 1,675 | 296 (248) | 0 | 23/31 | `A/2026-12-12__17-26-16/olofk__fusesoc-776_interface__mKifdVE` |
| olofk__fusesoc-776_interface | B | no | 14/15 | 350,592 / 48,514 / 5,665 | $0 / $0 / $0 | $0.0018 / $0.0024 / $0.0009 = $0.0051 | 0.878 | 902 | 178 (58) | 0 | 31/31 | `B/2026-12-12__13-22-27/olofk__fusesoc-776_interface__zdeBF3U` |
| olofk__fusesoc-776_interface | Best | **yes** | 15/15 | 818,206 / 440,645 / 20,163 | $0 / $0 / $0 | $0.0614 / $0.6610 / $0.1512 = $0.8736 | 0.650 | 4,723 | 438 (385) | 0 | 29/31 | `BEST/2026-12-12__17-50-43/olofk__fusesoc-776_interface__bnCdqfA` |
| sigma67__ytmusicapi-909_interface | A | no | 5/25 +14 err | 531,780 / 176,245 / 13,105 | $0 / $0 / $0 | $0.0399 / $0.2644 / $0.0983 = $0.4025 | 0.751 | 3,776 | 726 (479) | 0 | 30/31 | `A/2026-12-12__17-26-16/sigma67__ytmusicapi-909_interfac__QKmVpVo` |
| sigma67__ytmusicapi-909_interface | B | no | 0/0 +1 err | 568,128 / 55,665 / 9,821 | $0 / $0 / $0 | $0.0028 / $0.0028 / $0.0016 = $0.0072 | 0.911 | 2,300 | 183 (131) | 0 | 31/31 | `B/2026-12-12__15-55-21/sigma67__ytmusicapi-909_interfac__7gHJKEg` |
| sigma67__ytmusicapi-909_interface | Best | no | 0/0 +1 err | 667,335 / 105,693 / 48,875 | $0 / $0 / $0 | $0.0500 / $0.1585 / $0.3666 = $0.5752 | 0.863 | 2,561 | 399 (324) | 0 | 26/31 | `BEST/2026-12-12__17-50-43/sigma67__ytmusicapi-909_interfac__uoGDC4K` |

## Per configuration

| Config | Tasks passed | Cost per passed task, prices paid: cached / uncached / output = total | Cost per passed task, reference: cached / uncached / output = total | Total reference cost: cached / uncached / output = total | Cache hit | Median latency per LLM call ms | Median wall-clock per task s | Switches |
|---|---|---|---|---|---|---|---|---|
| A | **0/5** | n/a (no task passed); total paid $0 / $0 / $0 = $0 | n/a (no task passed); total $0.1539 / $0.8913 / $0.4493 = $1.4945 | $0.1539 / $0.8913 / $0.4493 = $1.4945 | 0.775 | 2,484 | 222 | 0 |
| B | **0/5** | n/a (no task passed); total paid $0 / $0 / $0 = $0 | n/a (no task passed); total $0.0150 / $0.0152 / $0.0076 = $0.0379 | $0.0150 / $0.0152 / $0.0076 = $0.0379 | 0.908 | 1,258 | 200 | 0 |
| Best | **1/5** | $0 / $0 / $0 = $0 | $0.2492 / $1.3608 / $0.7905 = $2.4005 | $0.2492 / $1.3608 / $0.7905 = $2.4005 | 0.778 | 2,908 | 277 | 2 |

## Where Best did worse than A, and what the numbers say
- **Best cost more than A.** $2.40 against $1.49 at reference prices, 61% more, on the same strong model. Routing saved nothing: Best stayed on Hydrogen for 147 of its 155 calls, because the no-progress signal kept asking for the strong model.
- **Best's two switches were both failovers**, not planned step-downs. On copier and pyinfra, decision 28, after 3 provider errors in a row, Best moved to Nemotron. Neither task's result changed.
- **Best did worse than A on ytmusicapi.** Its final code fails at test collection (0 tests run); A's code ran the tests (5 passed).
- **Best was slower:** median latency 2,908 ms against A's 2,484 ms, and median wall-clock 277 s against 222 s.
- **Best passed one task (fusesoc) that A did not, but routing did not cause it.**
  - In that run Best used Hydrogen for all 31 calls, as A did.
  - Best had 29 successful calls there against A's 23; A lost 7 calls to "resource exhausted" 429s and 1 to a 503.
  - One pass in five runs is within run-to-run variation.
- **Partial test counts are mostly tests that already passed.** copier 6/7, pyinfra 10/13 and fusesoc 14/15 are the same for A and B.
- **B was cheapest and fastest per call**, and passed nothing.
- **Replay:** replaying Best's 155 decisions under policy 0.4.0 changes 0 of them (`runs/analysis/replay_best.txt`).

**What is not in this table, and where it is:**
- Earlier held-out runs of A and Best on `gemini-3.8-flash` (policy 0.3.0), replaced because free-tier quota errors cut their turns: KNOWN_GAPS 6.
- One B trial that hit a Harbor verifier-download error and was rerun: KNOWN_GAPS 6.
- Per-task provider errors (429/503) and key recoveries: `runs/analysis/heldout_rows.json`, FAILURES.md.
- The receipts' `reference_spend_usd` charges cached input at the full input price, so it is an upper bound (KNOWN_GAPS 13). The table above prices cached input at the cache-read price.
