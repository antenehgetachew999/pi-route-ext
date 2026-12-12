// E1: does pi.setModel() called mid-run take effect at the next LLM call?
// Method: run a multi-turn task on model A. At turn_start of turn index 1, call pi.setModel(model B).
// Read the log: compare `payload_model` of later provider_request events and `model` of later assistant_message events.
// Result goes to interim/evidence/E1/ and is cited in SOURCES.md as "observed". Answers brief Requirement 9.
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { attachObservers, log, parseModel } from "./lib/explog.ts";

export default function (pi: ExtensionAPI) {
  attachObservers(pi, "e1");
  let done = false;
  pi.on("turn_start", async (event, ctx) => {
    if (event.turnIndex !== 1 || done) return;
    done = true;
    const target = parseModel(process.env.EXP_MODEL_B);
    const model = target ? ctx.modelRegistry.find(target[0], target[1]) : undefined;
    const ok = model ? await pi.setModel(model) : false;
    log({ exp: "e1", ev: "setModel_called", turnIndex: event.turnIndex, ok, target: process.env.EXP_MODEL_B ?? null, found: !!model });
  });
}
