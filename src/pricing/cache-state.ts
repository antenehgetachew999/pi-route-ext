// CacheState: is a model's prompt cache warm for the current prefix? (spec/05 "Cache state", A7, A9)
// Derived from the message list on every call: the model's last successful response gives its
// request START time (AssistantMessage.timestamp) and the prefix it sent. No `reason` filter:
// every request counts, including tool-loop continuations (the S1 fix, by construction).
import { responses, type Msg } from "../signals.ts";
import type { CacheView } from "../types.ts";

export interface CacheInputs {
  messages: readonly Msg[];
  provider: string;
  id: string;
  /** Cache lifetime in seconds: Pi catalog promptCache when known, else prices.json (A7). */
  ttl_s: number;
  now_ms: number;
  /** Time of the latest session_compact event in this process, or null (A9). */
  last_compaction_ms: number | null;
}

/** Warm while less than 90% of the lifetime has passed since the last request start (spec/05). */
export const WARM_FRACTION = 0.9;

export function cacheView(i: CacheInputs): CacheView {
  const resp = responses(i.messages);
  let lastIdx = -1;
  for (let k = resp.length - 1; k >= 0; k--) {
    if (resp[k]!.provider === i.provider && resp[k]!.model === i.id) { lastIdx = k; break; }
  }
  if (lastIdx < 0) {
    return { warm: false, idle_s: null, ttl_s: i.ttl_s, last_request_start: null, covered: 0, compaction_since: false, stale_prefix: false };
  }
  const m = resp[lastIdx]!;
  const idle_s = Math.max(0, (i.now_ms - m.timestamp) / 1000);
  const compaction_since = i.last_compaction_ms !== null && i.last_compaction_ms >= m.timestamp;
  // Pi drops another model's thinking blocks after a switch, which changes the prefix this model
  // cached. If a different model answered with thinking content since, treat the prefix as stale.
  const stale_prefix = resp.slice(lastIdx + 1).some(
    (r) => (r.provider !== i.provider || r.model !== i.id) && r.content.some((c) => c.type === "thinking"),
  );
  const prefixSent = m.usage.input + m.usage.cacheRead + m.usage.cacheWrite;
  const warm = idle_s < WARM_FRACTION * i.ttl_s && prefixSent > 0 && !compaction_since && !stale_prefix;
  return {
    warm,
    idle_s: Math.round(idle_s * 10) / 10,
    ttl_s: i.ttl_s,
    last_request_start: new Date(m.timestamp).toISOString(),
    covered: warm ? prefixSent : 0,
    compaction_since,
    stale_prefix,
  };
}
