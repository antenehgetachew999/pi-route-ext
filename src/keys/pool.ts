// KeyPool: spreads requests over several API keys of one provider (tutors' free-key setup, CHANGELOG v0.2.2).
// An availability layer BELOW the policy gate: it never changes which model answers, only which key pays.
//
// Why proactive rotation (E5, runs/experiments/E5/CONCLUSION.md):
// - Keys are swapped on Pi's built-in provider (same provider name), because Pi keeps Gemini thought
//   signatures only when provider and model match; a per-key provider alias would strip them (E3 400).
// - Pi never retries Gemini's daily-quota 429 (its text says "billing", which pi-ai treats as
//   non-retryable), so the router cannot react to it; keys are therefore used in turn from the start.
// - T-16: when a run still ends on such a refusal, index.ts retires the key and asks Pi for one
//   continuation at agent_before_settle: Pi drops the errored turn, and index.ts appends one hidden
//   custom_message at the end so the context does not end on an assistant turn (KNOWN_GAPS 20).
// Keys are read from the environment by NAME only; the value is never logged, traced or written.
// No Pi import here, so it is testable; index.ts applies the choice with pi.registerProvider.

export interface KeyChoice { provider: string; env: string; label: string }

export interface KeyPoolState { provider: string; envs: string[]; used: Record<string, number>; exhausted: string[] }

/** Env var names for a provider's keys: PREFIX_1..PREFIX_n (gaps allowed, sorted numerically), else PREFIX. */
export function keyEnvNames(prefix: string, env: NodeJS.ProcessEnv): string[] {
  const numbered = Object.keys(env)
    .filter((k) => new RegExp(`^${prefix}_\\d+$`).test(k) && (env[k] ?? "").trim() !== "")
    .sort((a, b) => Number(a.slice(prefix.length + 1)) - Number(b.slice(prefix.length + 1)));
  if (numbered.length) return numbered;
  return (env[prefix] ?? "").trim() ? [prefix] : [];
}

/** Daily-quota or key-level refusals: skip this key for the rest of the session. */
const KEY_DEAD = /quota|resource.?exhausted|api key not valid|invalid api key|key limit exceeded|\b401\b|\b403\b/i;

/** True for an error that condemns the key, not the model (T-16). A 503 or a timeout is not one. */
export function isKeyDead(errorMessage: string | null | undefined): boolean {
  return KEY_DEAD.test(errorMessage ?? "");
}

/** T-16: most times one session continues past key-level refusals before it lets the run end. */
export const MAX_KEY_RECOVERIES = 10;

export class KeyPool {
  readonly provider: string;
  readonly envs: string[];
  private next: number;
  private used: Record<string, number> = {};
  private exhausted = new Set<string>();

  /** `start` spreads concurrent sessions over different keys (e.g. a hash of the run id). */
  constructor(provider: string, envs: string[], start = 0) {
    this.provider = provider;
    this.envs = envs;
    this.next = envs.length ? ((start % envs.length) + envs.length) % envs.length : 0;
  }

  get size(): number { return this.envs.length; }

  /** Keys not yet retired in this session. */
  get live(): number { return this.envs.length - this.exhausted.size; }

  /** Next usable key in turn; null when the pool is empty or every key is exhausted. */
  pick(): KeyChoice | null {
    for (let i = 0; i < this.envs.length; i++) {
      const env = this.envs[(this.next + i) % this.envs.length]!;
      if (this.exhausted.has(env)) continue;
      this.next = (this.envs.indexOf(env) + 1) % this.envs.length;
      this.used[env] = (this.used[env] ?? 0) + 1;
      return { provider: this.provider, env, label: labelOf(this.provider, env) };
    }
    return null;
  }

  /** Record a failed attempt; a quota or auth refusal retires the key for this session. Returns true if retired. */
  reportFailure(env: string, errorMessage: string | null | undefined): boolean {
    if (!this.envs.includes(env) || !isKeyDead(errorMessage)) return false;
    this.exhausted.add(env);
    return true;
  }

  state(): KeyPoolState {
    return { provider: this.provider, envs: [...this.envs], used: { ...this.used }, exhausted: [...this.exhausted] };
  }
}

/** Trace label: provider and key number only, never the key. GEMINI_API_KEY_7 -> "google#7". */
export function labelOf(provider: string, env: string): string {
  const m = /_(\d+)$/.exec(env);
  return `${provider}#${m ? m[1] : "1"}`;
}

/** Stable start offset from a run id, so parallel trials begin on different keys. */
export function startOffset(seed: string | null | undefined): number {
  let h = 0;
  for (const c of seed ?? "") h = (h * 31 + c.charCodeAt(0)) >>> 0;
  return h;
}

/** Env var prefix per provider. Providers without a pool use Pi's normal key resolution. */
export const KEY_PREFIX: Record<string, string> = { google: "GEMINI_API_KEY", openrouter: "OPENROUTER_API_KEY" };
