# E6: gemini-4-hydrogen in Pi 1.8.0 with key rotation (2026-12-12)

Question: before switching the strong model to `google/gemini-4-hydrogen` (CHANGELOG v0.4.0), does it work through route-ext on the free tier, with tool calls, and does its history stay valid when the key changes between calls (E5 showed this for gemini-3.8-flash)?

Run: dev container, `ROUTE_EXT_MODE=pin_strong` (config A), all 30 Gemini keys in the pool, prompt asking for one `read` and one `bash` tool call. Files: `stdout.txt`, `traces/E6-hydrogen.jsonl`, `runs/E6-hydrogen.receipt.json`.

Observed:
- Call 1: key `google#24`, HTTP 200, `stopReason: toolUse` (two tool calls), 2,204 input / 126 output tokens reported by the provider.
- Call 2: key `google#25` (different key), history with Hydrogen's tool calls, HTTP 200, `stop`, correct answer (`route-ext`, 12 entries).
- Pi 1.8.0's built-in `google` catalog lists `gemini-4-hydrogen` (1,048,576 context, $1.50 / $7.50 per M, cache read $0.075); no catalog change needed.
- Earlier the same day one direct free-tier call (`generateContent`, key 30) returned 200.

Conclusion: Hydrogen works through the key pool with tool calls and a key change between calls. Not shown: its free-tier daily limit (only visible in a 429), behaviour over a long task, and cross-model history (covered by `noswitch.incompatible_history`, which keys on the provider and model of earlier tool calls, not the model version).
