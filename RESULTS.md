# RESULTS: held-out SWE-rebench tasks, configs A, B and Best

Every held-out id from `heldout_ids.txt`, run once per config. Each number comes from the run folder named in the last column, computed by `python3 scripts/results_table.py <job folders> --json`. The saved output is `runs/analysis/heldout_rows.json`. Tuning runs are not in this file (P6).

**Setup (same for all three configs):**
- Harbor 0.28.0 on Daytona.
- Dataset `swe-rebench/swe-rebench-leaderboard@sha256:ebe7444e…910dca`.
- Pi 1.8.0 with route-ext 0.3.1 (tag `route-ext-v0.3.1`) and policy 0.3.0 (tag `policy-v0.3.0-frozen`).
- 30 model turns per task, 4 GB memory, 10 GB disk.
- Free-tier keys: actual spend $0.

| Config | Mode | Model(s) |
|---|---|---|
| A | `pin_strong` | `google/gemini-3.8-flash` |
| B | `pin_cheap` | `openrouter/nvidia/nemotron-3.5-lightning:free` |
| Best | `route` | rules engine (no LLM) |

**Column meanings:**
- **Reward:** Harbor verifier reward; 1 means the task is solved.
- **OK/calls:** model calls that returned 200, out of all routed calls. A call that fails also uses one of the 30 turns.
- **Quota 429:** Gemini daily-quota refusals.
- **Other 429:** Gemini's "Resource has been exhausted (e.g. check quota)".
- **Key rec.:** dead key retired and the task continued (T-16).
- **Failover:** switch to the other model after 3 provider errors in a row (`retry.failover`).
- **Reference spend:** what the tokens would cost at published prices (input-side tokens × input price + output × output price; checked 2026-12-12). Actual spend is $0 in every row.

| Held-out id | Config | Reward | OK/calls | Quota 429 | Other 429 | 503 | Key rec. | Failover | Model mix (calls) | Reference spend | Tokens in / out | Agent wall s | Run (under `runs/harbor/<config>/`) |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| nesquena__hermes-webui-330_interface | A | 0 | 21/31 | 9 | 0 | 1 | 9 | 0 | gemini-3.8-flash 31 | $0.1792 | 230,488 / 1,698 | 456 | `2026-12-12__15-01-45/nesquena__hermes-webui-330_inter__mRzqRnx` |
| nesquena__hermes-webui-330_interface | B | 0 | 31/31 | 0 | 0 | 0 | 0 | 0 | nemotron-3.5-lightning 31 | $0.0787 | 1,519,353 / 16,843 | 169 | `2026-12-12__13-22-27/nesquena__hermes-webui-330_inter__qBDr3Bc` |
| nesquena__hermes-webui-330_interface | Best | 0 | 19/30 | 8 | 0 | 3 | 8 | 0 | gemini-3.8-flash 30 | $0.1673 | 210,498 / 2,527 | 542 | `2026-12-12__15-02-05/nesquena__hermes-webui-330_inter__rNG9Sg8` |
| pyinfra-dev__pyinfra-1679_interface | A | 0 | 21/31 | 6 | 0 | 4 | 6 | 0 | gemini-3.8-flash 31 | $0.1879 | 215,673 / 6,971 | 767 | `2026-12-12__15-01-45/pyinfra-dev__pyinfra-1679_interf__xTgw7Xr` |
| pyinfra-dev__pyinfra-1679_interface | B | 0 | 31/31 | 0 | 0 | 0 | 0 | 0 | nemotron-3.5-lightning 31 | $0.0251 | 463,834 / 11,739 | 127 | `2026-12-12__13-22-27/pyinfra-dev__pyinfra-1679_interf__tcCwjkr` |
| pyinfra-dev__pyinfra-1679_interface | Best | 0 | 17/31 | 10 | 0 | 4 | 10 | 0 | gemini-3.8-flash 31 | $0.1053 | 122,528 / 3,573 | 833 | `2026-12-12__15-02-05/pyinfra-dev__pyinfra-1679_interf__chAPrAE` |
| copier-org__copier-2646 | A | 0 | 19/31 | 1 | 8 | 3 | 1 | 0 | gemini-3.8-flash 31 | $0.1178 | 150,919 / 1,228 | 781 | `2026-12-12__15-01-45/copier-org__copier-2646__bhsNbaA` |
| copier-org__copier-2646 | B | 0 | 31/31 | 0 | 0 | 0 | 0 | 0 | nemotron-3.5-lightning 31 | $0.0158 | 303,970 / 3,716 | 53 | `2026-12-12__13-22-27/copier-org__copier-2646__f2VsEiD` |
| copier-org__copier-2646 | Best | 0 | 24/31 | 2 | 4 | 1 | 2 | 1 | gemini-3.8-flash 17, nemotron-3.5-lightning 14 | $0.0499 | 212,443 / 2,070 | 364 | `2026-12-12__15-02-05/copier-org__copier-2646__qnWPNm3` |
| olofk__fusesoc-776_interface | A | 0 | 17/30 | 7 | 0 | 6 | 6 | 0 | gemini-3.8-flash 30 | $0.2262 | 269,499 / 6,427 | 519 | `2026-12-12__15-01-45/olofk__fusesoc-776_interface__PbQLEP9` |
| olofk__fusesoc-776_interface | B | 0 | 31/31 | 0 | 0 | 0 | 0 | 0 | nemotron-3.5-lightning 31 | $0.0209 | 399,106 / 5,665 | 58 | `2026-12-12__13-22-27/olofk__fusesoc-776_interface__zdeBF3U` |
| olofk__fusesoc-776_interface | Best | 0 | 23/31 | 5 | 0 | 3 | 5 | 0 | gemini-3.8-flash 31 | $0.2535 | 293,344 / 8,940 | 656 | `2026-12-12__15-02-05/olofk__fusesoc-776_interface__p9YBRPn` |
| sigma67__ytmusicapi-909_interface | A | 0 | 6/30 | 10 | 14 | 0 | 9 | 0 | gemini-3.8-flash 30 | $0.0251 | 27,514 / 1,203 | 360 | `2026-12-12__15-01-45/sigma67__ytmusicapi-909_interfac__qMaYnR5` |
| sigma67__ytmusicapi-909_interface | B | 0 | 31/31 | 0 | 0 | 0 | 0 | 0 | nemotron-3.5-lightning 31 | $0.0328 | 623,793 / 9,821 | 131 | `2026-12-12__15-55-21/sigma67__ytmusicapi-909_interfac__7gHJKEg` |
| sigma67__ytmusicapi-909_interface | Best | 0 | 13/30 | 9 | 5 | 3 | 8 | 0 | gemini-3.8-flash 30 | $0.2051 | 253,222 / 4,050 | 322 | `2026-12-12__15-02-05/sigma67__ytmusicapi-909_interfac__5Vk44pL` |

## Totals per config (5 tasks each)

| Config | Solved | OK/calls | Quota 429 | Other 429 | 503 | Key rec. | Failover | Reference spend | Actual spend | Tokens in / out | Agent wall s |
|---|---|---|---|---|---|---|---|---|---|---|---|
| A | 0/5 | 84/153 | 33 | 22 | 14 | 31 | 0 | $0.7363 | $0 | 894,093 / 17,527 | 2,883 |
| B | 0/5 | 155/155 | 0 | 0 | 0 | 0 | 0 | $0.1731 | $0 | 3,310,056 / 47,784 | 538 |
| Best | 0/5 | 96/153 | 34 | 9 | 14 | 33 | 1 | $0.7812 | $0 | 1,092,035 / 21,160 | 2,717 |

## What these numbers say
- **No config solved a held-out task.** Under these caps, the data cannot show that Best matches A, beats B, or does worse than either on pass rate. The null hypothesis (P1) stands.
- **Best cost more than A in reference dollars** ($0.78 vs $0.74) and much more than B ($0.17). Routing saved nothing here. Best stayed on Gemini for 139 of its 153 calls, because the no-progress and failed-command signals kept asking for the strong model. Its 14 Nemotron calls all came after the one failover; none came from a planned step-down.
- **A and Best lost many turns to provider errors, B lost none.** Quota 429s, other 429s and 503s took 69 of A's 153 calls and 57 of Best's 153. Every B call returned 200. A and Best therefore got fewer real model turns than B, so the three configs did not get equal effort. This is the largest confound; it is set out in KNOWN_GAPS.md.
- **Failover and key recovery ran on held-out data.** There was 1 failover (Best, copier) and 64 key recoveries (31 in A, 33 in Best). Replaying Best's 153 decisions under policy 0.3.0 changes 0 of them (`runs/analysis/replay_best.txt`).

## Held-out runs not used above
These runs are kept in `runs/` as evidence; they are not part of the table.
- **First A run**, `runs/harbor/A/2026-12-12__13-22-27`: reward 0 on the 4 tasks that ran. Each of those tasks ended on its first Gemini daily-quota 429, after 7–17 calls, because Pi does not retry that error. pyinfra got a `DaytonaNotFoundError` and made no model call. The cause was our key setup, not the model, so A was rerun after T-16 (CHANGELOG v0.3.1).
- **B ytmusicapi, first attempt**, `runs/harbor/B/2026-12-12__13-22-27/sigma67__…wHxwbAr`: the agent ran its 31 calls, but Harbor failed to download the verifier output (`DownloadVerifierDirError`), so there is no reward. It was rerun as `runs/harbor/B/2026-12-12__15-55-21`.
- **B and T-16:** B was not rerun after T-16 because its runs had no key errors; T-16 only acts on a key-level refusal.
