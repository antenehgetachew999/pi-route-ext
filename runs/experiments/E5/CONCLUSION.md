# E5 key rotation (2026-12-12)

Script: `experiments/e5_key_rotation.ts`. Logs: `log.jsonl`, `stdout.txt` (rotation over keys 1-5), `log-invalid-key.jsonl`, `stdout-invalid-key.txt` (key 2 replaced by an invalid key). Model: `google/gemini-3.8-flash` (AI Studio free tier), fixture task from `experiments/make_fixture.sh`.

What we saw:
1. Swapping only the key of the built-in `google` provider with `pi.registerProvider("google", { apiKey: "$GEMINI_API_KEY_<i>" })` before each request works: 9 calls with tool calls rotated keys 1,2,3,4,5,1,2,3,4 and the task finished with no 400. Gemini accepted thought signatures produced under a different key, because Pi still sees the same provider and model and keeps them (pi-ai `transform-messages.js` isSameModel, `google-shared.js` isSameProviderAndModel).
2. The swap really changes the key per request: with an invalid key in slot 2, call 1 succeeded and call 2 returned `400 API key not valid`.
3. Gemini's implicit cache kept reading across key changes (cacheRead 5,183 -> 16,383 over calls 3-8; 0 on call 9). Either the cache is not tied to the key's project, or the keys share a project (to be checked on the AI Studio dashboard: keys in one project also share one daily quota).
4. Pi does not retry Gemini's daily-quota 429 ("You exceeded your current quota, please check your plan and billing details"): "billing" is in pi-ai's NON_RETRYABLE pattern (`utils/retry.js`), so the run ends and route() is not called again. Rotation on 429 therefore cannot be reactive; keys must be spread before any one runs out.

What it means for the design: a per-key provider alias is ruled out (it would strip signatures). Key choice is a separate layer below the policy gate: same provider name, key swapped per request, spread across keys proactively with a per-key daily budget, logged by key index (never the key).
