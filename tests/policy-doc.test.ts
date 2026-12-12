// Constitution: every rule in POLICY.md has code, and every rule in code is in POLICY.md.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PACKAGE_ROOT } from "../src/config.ts";
import { BUILTIN_RULE_IDS } from "../src/policy/gate.ts";
import { policy } from "./helpers.ts";

test("rule ids in POLICY.md == policy.yaml ids + built-in decision ids", () => {
  const doc = readFileSync(join(PACKAGE_ROOT, "POLICY.md"), "utf8");
  const docIds = new Set([...doc.matchAll(/^\| `([a-z0-9_.]+)` \|/gm)].map((m) => m[1]!));
  const p = policy();
  const codeIds = new Set<string>([
    ...p.floors.map((r) => r.id), ...p.step_up.map((r) => r.id), ...p.step_down.map((r) => r.id), ...p.no_switch.map((r) => r.id),
    ...p.provider_errors.map((r) => r.id), ...BUILTIN_RULE_IDS,
  ]);
  assert.deepEqual([...docIds].sort(), [...codeIds].sort());
});

test("every gate rule id written in gate.ts source is declared", () => {
  const src = readFileSync(join(PACKAGE_ROOT, "src/policy/gate.ts"), "utf8");
  const p = policy();
  const declared = new Set<string>([...BUILTIN_RULE_IDS, ...p.no_switch.map((r) => r.id), ...p.provider_errors.map((r) => r.id)]);
  for (const m of src.matchAll(/base\([^,()]+, [^,()]+, "([a-z0-9_.]+)"\)/g)) assert.ok(declared.has(m[1]!), `gate.ts writes undeclared rule ${m[1]}`);
});
