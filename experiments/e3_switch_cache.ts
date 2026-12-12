// E3: cost and cache behaviour of a model switch on a warm session, incl. switching back (A,A,A,B,B,A,A by default).
// Method: virtual model returns model A or B per request following EXP_MODEL_SEQ.
// Questions: (1) does the first request on B write the whole prefix (cacheWrite ~ prefix)? (2) does switching back to A within its
// cache lifetime still read A's cache? (3) how do estimates from scripts/switch_math.py compare with reported usage?
// (4) does Pi's cache warming fire (see cache_warming_decision events)?
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { attachObservers, log, parseModel } from "./lib/explog.ts";

export default function (pi: ExtensionAPI) {
  attachObservers(pi, "e3");
  const seq = (process.env.EXP_MODEL_SEQ ?? "A,A,A,B,B,A,A").split(",");
  pi.registerVirtualModel<{ n: number }>({
    provider: "exp",
    id: "switch",
    name: "E3 switch test",
    thinkingLevels: ["medium"],
    async route(request, ctx) {
      const n = request.state?.n ?? 0;
      const which = seq[Math.min(n, seq.length - 1)];
      const spec = parseModel(which === "B" ? process.env.EXP_MODEL_B : process.env.EXP_MODEL_A);
      const model = spec ? ctx.modelRegistry.find(spec[0], spec[1]) : undefined;
      if (!model) throw new Error("E3: set EXP_MODEL_A and EXP_MODEL_B as provider/id");
      const usage = ctx.getContextUsage();
      log({ exp: "e3", ev: "route", n, which, reason: request.reason, context_tokens: usage?.tokens ?? null,
            previous: request.previous ? `${request.previous.model.provider}/${request.previous.model.id}` : null,
            model: `${model.provider}/${model.id}`, cost_rates: (model as any).cost ?? null,
            promptCache: (model as any).promptCache ?? null, contextWindow: model.contextWindow });
      return { model, thinkingLevel: "medium", state: { n: n + 1 } };
    },
  });
}
