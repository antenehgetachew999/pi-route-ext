// E4: what does a compaction do to the cache? Method: after turn EXP_COMPACT_AT (default 3) call ctx.compact().
// Read cacheRead before and after. Also log the session_before_compact / session_compact events.
// If compacting inside a run errors in your Pi version, note it in the evidence file; that is itself a finding.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { attachObservers, log } from "./lib/explog.ts";

export default function (pi: ExtensionAPI) {
  attachObservers(pi, "e4");
  const at = Number(process.env.EXP_COMPACT_AT ?? 3);
  let done = false;
  pi.on("turn_end", async (event, ctx) => {
    if (done || event.turnIndex !== at) return undefined;
    done = true;
    log({ exp: "e4", ev: "compact_requested", turnIndex: event.turnIndex, context: ctx.getContextUsage() ?? null });
    ctx.compact({
      customInstructions: "Keep file names and the current plan.",
      onComplete: (result) => log({ exp: "e4", ev: "compact_complete", result: result ?? null }),
      onError: (error) => log({ exp: "e4", ev: "compact_error", message: String((error as any)?.message ?? error) }),
    });
    return undefined;
  });
}
