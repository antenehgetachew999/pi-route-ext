// E2: does changing reasoning effort keep the provider prompt cache?
// Method: a virtual model keeps the SAME physical model but changes thinkingLevel per request following EXP_EFFORT_SEQ
// (default low,low,high,high,low,low,...). Read cacheRead / cacheWrite per request in the log.
// If cacheRead collapses right after an effort-only change, effort is not free for that provider.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { attachObservers, log, parseModel } from "./lib/explog.ts";

export default function (pi: ExtensionAPI) {
  attachObservers(pi, "e2");
  const seq = (process.env.EXP_EFFORT_SEQ ?? "low,low,high,high,low,low,high,high").split(",") as any[];
  pi.registerVirtualModel<{ n: number }>({
    provider: "exp",
    id: "effort",
    name: "E2 effort test",
    thinkingLevels: ["low", "high"],
    async route(request, ctx) {
      const n = request.state?.n ?? 0;
      const spec = parseModel(process.env.EXP_MODEL_A);
      const model = spec ? ctx.modelRegistry.find(spec[0], spec[1]) : undefined;
      if (!model) throw new Error("E2: EXP_MODEL_A not found, set EXP_MODEL_A=provider/id");
      const level = seq[Math.min(n, seq.length - 1)];
      log({ exp: "e2", ev: "route", n, reason: request.reason, level, model: `${model.provider}/${model.id}` });
      return { model, thinkingLevel: level, state: { n: n + 1 } };
    },
  });
}
