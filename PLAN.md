# PLAN to the interim (M = manual, C = code/agent, M+C = both). Deadline: Wed 20:00 UTC; aim to submit 2 hours early.

| # | Task | Type | Output | Done |
|---|------|------|--------|------|
| 0.1 | Throwaway container/VM, Docker, >= 30 GB disk, no personal credentials | M | | [ ] |
| 0.2 | Spend-capped API keys for 2 providers, as env vars inside the container | M | | [ ] |
| 0.3 | Open Sim Hours Author page; read authoring skill; test Import & check on a tiny dummy | M | | [ ] |
| 0.4 | `PI_VERSION=<pin> bash experiments/e0_verify_api.sh > interim/evidence/E0.txt`; fill VERSIONS.md | C+M | E0.txt | [ ] |
| 0.5 | `pi auth` for both providers; `pi --list-models`; choose strong and cheap model ids | M | | [ ] |
| 1.1 | `export EXP_MODEL_A=... EXP_MODEL_B=...; bash experiments/run_experiments.sh e1` | C+M | E1/ | [ ] |
| 1.2 | e3 (switch + switch back + warming events) | C+M | E3/ | [ ] |
| 1.3 | e2 (effort vs cache) | C+M | E2/ | [ ] |
| 1.4 | e4 (compaction) | C+M | E4/ | [ ] |
| 1.5 | Write CONCLUSION.md in each (3 lines) | M | | [ ] |
| 2.1 | Fill `policy/prices.json` from provider pages; rerun `python3 scripts/scenario_numbers.py` | M+C | | [ ] |
| 2.2 | Review and adjust `spec/` (decisions A1..A16) against experiment results | M | spec v0.1 frozen | [ ] |
| 3.1 | Choose S3 variant from E-results; delete other variants | M | S3.md | [ ] |
| 3.2 | Transcribe WORLD.md + S1..S5 into Sim Hours; Import & check; fix | M | ADMISSION.md | [ ] |
| 4.1 | Finish SOURCES.md (read pages in full) | M | | [ ] |
| 4.2 | Finalise PREDICTIONS.md (distinct, reasoned numbers) | M | | [ ] |
| 5.1 | Repo layout check, README stub with install command placeholders | M | | [ ] |
| 5.2 | Commit, tag `interim`, push, submit link + commit hash | M | | [ ] |
| 5.3 | Rehearse: trace S1 symptom to cause, defend a decoy, explain one probability, say where the world simplifies | M | | [ ] |

## After the interim (Thu-Sat)
Spec-driven build: write `tasks/T-xx.md` from spec/02 (one per component), have the agent implement with tests, tune on NON-held-out tasks, freeze policy and tag Friday, run A/B/Best on held-out ids, then RESULTS, FAILURES (computed by detectors), CLAIMS, KNOWN_GAPS, MEMO.
