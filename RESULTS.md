# RESULTS: held-out SWE-rebench tasks, configs A, B and Best

Every held-out id from `heldout_ids.txt`, run once per config. Each number comes from the run folder named in the last column, computed by `python3 scripts/results_table.py <job folders> --json` (saved output: `runs/analysis/heldout_rows.json`). Tuning runs are not in this file (P6).

**Setup:**
- Harbor 0.28.0 on Daytona.
- Dataset `swe-rebench/swe-rebench-leaderboard@sha256:ebe7444e…910dca`.
- Pi 1.8.0 with route-ext 0.3.1 (quota recovery, T-16).
- Caps: 30 model turns per task, 4 GB memory, 10 GB disk.
- Free-tier keys, so actual spend is $0 in every row.

| Config | Mode | Model(s) | Policy | Run date and CPUs |
|---|---|---|---|---|
| A | `pin_strong` | `google/gemini-4-hydrogen` | 0.4.0, tag `policy-v0.4.0-frozen` | 2026-12-12, 4 CPUs |
| B | `pin_cheap` | `openrouter/nvidia/nemotron-3.5-lightning:free` | 0.3.0 | 2026-12-12, default CPUs |
| Best | `route` (rules engine, no LLM) | Hydrogen and Nemotron | 0.4.0 | 2026-12-12, 4 CPUs |

B's routing rules are identical in 0.3.0 and 0.4.0; the two versions differ only in the strong model, which B never calls. The CPU count changes sandbox speed only.

**Column meanings:**
- **Reward:** Harbor verifier reward; 1 means solved.
- **Tests:** the verifier's pytest summary. Most passing tests already passed before any change; the task is the failing ones (see "What these numbers say").
- **OK/calls:** model calls that returned 200, out of all routed calls. A failed call also uses one of the 30 turns.
- **Quota 429:** daily-quota refusals (Gemini free tier: 20 requests per day per project per model).
- **Other 429:** "Resource has been exhausted".
- **Key rec.:** dead key retired and the task continued (T-16).
- **Failover:** moved to the other model after 3 provider errors in a row.
- **Reference spend:** the cost at published prices, checked 2026-12-12. Cache reads are charged at the full input price, so it is an upper bound (KNOWN_GAPS 13).

| Held-out id | Config | Reward | Tests | OK/calls | Quota 429 | Other 429 | 503 | Key rec. | Failover | Model mix (calls) | Reference spend | Tokens in / out | Agent wall s | Run (under `runs/harbor/`) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| nesquena__hermes-webui-330_interface | A | 0 | 4 passed / 4 failed | 27/30 | 0 | 3 | 0 | 0 | 0 | gemini-4-hydrogen 30 | $1.2291 | 785,334 / 6,815 | 106 | `A/2026-12-12__17-19-13/nesquena__hermes-webui-330_inter__6AqJgEy` |
| nesquena__hermes-webui-330_interface | B | 0 | 3 passed / 5 failed | 31/31 | 0 | 0 | 0 | 0 | 0 | nemotron-3.5-lightning 31 | $0.0787 | 1,519,353 / 16,843 | 169 | `B/2026-12-12__13-22-27/nesquena__hermes-webui-330_inter__qBDr3Bc` |
| nesquena__hermes-webui-330_interface | Best | 0 | 4 passed / 4 failed | 23/31 | 5 | 1 | 2 | 5 | 0 | gemini-4-hydrogen 31 | $1.1350 | 746,866 / 1,964 | 99 | `BEST/2026-12-12__17-50-43/nesquena__hermes-webui-330_inter__iLHcPMS` |
| pyinfra-dev__pyinfra-1679_interface | A | 0 | 10 passed / 3 failed | 25/30 | 0 | 5 | 0 | 0 | 0 | gemini-4-hydrogen 30 | $0.7512 | 407,339 / 18,690 | 183 | `A/2026-12-12__17-26-16/pyinfra-dev__pyinfra-1679_interf__vorar3D` |
| pyinfra-dev__pyinfra-1679_interface | B | 0 | 10 passed / 3 failed | 31/31 | 0 | 0 | 0 | 0 | 0 | nemotron-3.5-lightning 31 | $0.0251 | 463,834 / 11,739 | 127 | `B/2026-12-12__13-22-27/pyinfra-dev__pyinfra-1679_interf__tcCwjkr` |
| pyinfra-dev__pyinfra-1679_interface | Best | 0 | 10 passed / 3 failed | 27/31 | 1 | 3 | 0 | 1 | 1 | gemini-4-hydrogen 27, nemotron-3.5-lightning 4 | $0.7598 | 545,753 / 13,003 | 196 | `BEST/2026-12-12__17-50-43/pyinfra-dev__pyinfra-1679_interf__WKLMY3j` |
| copier-org__copier-2646 | A | 0 | 6 passed / 1 failed | 28/31 | 0 | 3 | 0 | 0 | 0 | gemini-4-hydrogen 31 | $0.6783 | 384,847 / 13,472 | 152 | `A/2026-12-12__17-26-16/copier-org__copier-2646__HgbWSSQ` |
| copier-org__copier-2646 | B | 0 | 6 passed / 1 failed | 31/31 | 0 | 0 | 0 | 0 | 0 | nemotron-3.5-lightning 31 | $0.0158 | 303,970 / 3,716 | 53 | `B/2026-12-12__13-22-27/copier-org__copier-2646__f2VsEiD` |
| copier-org__copier-2646 | Best | 0 | 6 passed / 1 failed | 27/31 | 1 | 3 | 0 | 1 | 1 | gemini-4-hydrogen 27, nemotron-3.5-lightning 4 | $1.6657 | 1,143,960 / 26,508 | 217 | `BEST/2026-12-12__17-50-43/copier-org__copier-2646__ogb25Wt` |
| olofk__fusesoc-776_interface | A | 0 | 14 passed / 1 failed | 23/31 | 0 | 7 | 1 | 0 | 0 | gemini-4-hydrogen 31 | $0.5998 | 360,730 / 7,829 | 248 | `A/2026-12-12__17-26-16/olofk__fusesoc-776_interface__mKifdVE` |
| olofk__fusesoc-776_interface | B | 0 | 14 passed / 1 failed | 31/31 | 0 | 0 | 0 | 0 | 0 | nemotron-3.5-lightning 31 | $0.0209 | 399,106 / 5,665 | 58 | `B/2026-12-12__13-22-27/olofk__fusesoc-776_interface__zdeBF3U` |
| olofk__fusesoc-776_interface | Best | **1** | 15 passed / 0 failed | 29/31 | 2 | 0 | 0 | 2 | 0 | gemini-4-hydrogen 31 | $2.0395 | 1,258,851 / 20,163 | 385 | `BEST/2026-12-12__17-50-43/olofk__fusesoc-776_interface__bnCdqfA` |
| sigma67__ytmusicapi-909_interface | A | 0 | 5 passed / 20 failed / 14 errors | 30/31 | 1 | 0 | 0 | 1 | 0 | gemini-4-hydrogen 31 | $1.1603 | 708,025 / 13,105 | 479 | `A/2026-12-12__17-26-16/sigma67__ytmusicapi-909_interfac__QKmVpVo` |
| sigma67__ytmusicapi-909_interface | B | 0 | 0 passed / 1 collection error | 31/31 | 0 | 0 | 0 | 0 | 0 | nemotron-3.5-lightning 31 | $0.0328 | 623,793 / 9,821 | 131 | `B/2026-12-12__15-55-21/sigma67__ytmusicapi-909_interfac__7gHJKEg` |
| sigma67__ytmusicapi-909_interface | Best | 0 | 0 passed / 1 collection error | 26/31 | 5 | 0 | 0 | 5 | 0 | gemini-4-hydrogen 31 | $1.5261 | 773,028 / 48,875 | 324 | `BEST/2026-12-12__17-50-43/sigma67__ytmusicapi-909_interfac__uoGDC4K` |

## Totals per config (5 tasks each)

| Config | Solved | Tests passed (sum) | OK/calls | Quota 429 | Other 429 | 503 | Key rec. | Failover | Reference spend | Actual spend | Tokens in / out | Agent wall s |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| A | 0/5 | 39 | 133/153 | 1 | 18 | 1 | 1 | 0 | $4.4187 | $0 | 2,646,275 / 59,911 | 1,168 |
| B | 0/5 | 33 | 155/155 | 0 | 0 | 0 | 0 | 0 | $0.1731 | $0 | 3,310,056 / 47,784 | 538 |
| Best | **1/5** | 35 | 132/155 | 14 | 7 | 2 | 14 | 2 | $7.1261 | $0 | 4,468,458 / 110,513 | 1,221 |

## What these numbers say
- **Best solved one task (fusesoc) that A and B did not, but routing did not cause it.**
  - In that run Best never left Hydrogen (31 of 31 calls), so it ran the same model as A.
  - The difference is run-to-run variation: Best's fusesoc run had 29 successful calls against A's 23 (A lost 7 to "resource exhausted" 429s and 1 to a 503), plus the model's own randomness.
  - On 5 tasks, one solve is not a significant difference.
- **Best did worse than A on ytmusicapi** (P1). Best's final code fails at test collection (0 tests run), while A's code ran the tests (5 passed).
- **Partial test counts mostly reflect tests that already passed.** copier 6/7, pyinfra 10/13 and fusesoc 14/15 are identical for A, B and Best, B included. The task is the one or few failing tests, so the totals in the "Tests passed" column say little about quality.
- **Routing saved no money.**
  - Best's reference spend was $7.13, against A's $4.42 on the same model and B's $0.17.
  - Best stayed on Hydrogen for 147 of its 155 calls; `stepup.no_progress` kept asking for the strong model.
  - Its only Nemotron calls (4 on copier, 4 on pyinfra) came from failover after repeated errors at decision 28, not from a planned step-down. Neither task's result changed.
- **Quota no longer decided the outcome.** Failed calls fell from 69 (Flash A) to 20 (Hydrogen A), and from 57 (Flash Best) to 23 (Hydrogen Best).
  - Best still met 14 daily-quota 429s, because it ran after A on the same 30 keys, each allowed 20 Hydrogen requests a day. All 14 were recovered (T-16).
- **Replay.** Replaying Best's 155 decisions under policy 0.4.0 changes 0 of them (2 switches before and after; `runs/analysis/replay_best.txt`).

## Earlier held-out runs on gemini-3.8-flash (policy 0.3.0), replaced
The strong model was first `gemini-3.8-flash`. On the free tier, A and Best lost much of their 30-turn budget to quota and overload errors, so their effort was not comparable to B's. The strong model was changed to Hydrogen (CHANGELOG v0.4.0, rules unchanged), and A and Best were rerun. These runs are kept as evidence and are not used above.

| Run | Config | Solved | OK/calls | Reference spend | Folder |
|---|---|---|---|---|---|
| Flash A, first run (before T-16) | A | 0/4 + 1 Daytona error | 36/47 | n/a; each task ended on its first daily-quota 429 | `runs/harbor/A/2026-12-12__13-22-27` |
| Flash A, rerun (T-16) | A | 0/5 | 84/153 | $0.7363 | `runs/harbor/A/2026-12-12__15-01-45` |
| Flash Best | Best | 0/5 | 96/153 | $0.7812 | `runs/harbor/BEST/2026-12-12__15-02-05` |

The Flash figures come from `runs/analysis/heldout_rows_flash.json`, detector output from `runs/analysis/failures_best_flash.json`, and replay from `runs/analysis/replay_best_flash.txt` (153 decisions, 0 changed).

**The B ytmusicapi first attempt** (`runs/harbor/B/2026-12-12__13-22-27/sigma67__…wHxwbAr`) had a Harbor `DownloadVerifierDirError` and produced no reward. It was rerun as `runs/harbor/B/2026-12-12__15-55-21`.
