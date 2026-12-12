// E5 (final build, 2026-12-12): can the router rotate Gemini API keys mid-session without breaking the
// tool-call history? Pi keeps Gemini thought signatures only when an earlier message's provider AND model
// equal the target's (pi-ai transform-messages.js isSameModel, google-shared.js isSameProviderAndModel), so
// a per-key provider alias would strip them (the E3 400). This test keeps provider "google" and swaps only
// its key with pi.registerProvider("google", { apiKey: "$GEMINI_API_KEY_<i>" }) before each request.
// Questions: (1) does each request use the key we set? (2) does Gemini accept signatures produced under
// another project's key (no 400)? (3) what happens to Gemini's implicit cache across keys (cacheRead)?
// Run: EXP_LOG=... EXP_KEYS=1,2,3,4,5 pi -p --no-session -e experiments/e5_key_rotation.ts --model exp/keyrot "<prompt>"
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { attachObservers, log } from "./lib/explog.ts";

export default function (pi: ExtensionAPI) {
  attachObservers(pi, "e5");
  const keys = (process.env.EXP_KEYS ?? "1,2,3,4,5").split(",").map((s) => s.trim()).filter(Boolean);
  pi.registerVirtualModel<{ n: number }>({
    provider: "exp",
    id: "keyrot",
    name: "E5 key rotation",
    thinkingLevels: ["medium"],
    async route(request, ctx) {
      const n = request.state?.n ?? 0;
      const k = keys[n % keys.length]!;
      pi.registerProvider("google", { apiKey: `$GEMINI_API_KEY_${k}` });
      const model = ctx.modelRegistry.find("google", "gemini-3.8-flash");
      if (!model) throw new Error("E5: google/gemini-3.8-flash not in catalog");
      log({ exp: "e5", ev: "route", n, key: k, reason: request.reason,
            failed: request.failed ? { stopReason: request.failed.message?.stopReason, error: String(request.failed.message?.errorMessage ?? "").slice(0, 300) } : null,
            context_tokens: ctx.getContextUsage()?.tokens ?? null });
      return { model, thinkingLevel: "medium", state: { n: n + 1 } };
    },
  });
}
