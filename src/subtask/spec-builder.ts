// SpecBuilder (Level 2, A10, R4): the ONLY place route-ext assembles context (constitution P5).
// A sub-task gets a written spec, not the parent's conversation, so it starts with a fresh context
// and its own cache. What it loses: everything not written into the spec.
export interface SubtaskSpecInput {
  goal: string;
  files?: string[];
  context?: string;
  constraints?: string[];
  acceptance?: string[];
}

export const SPEC_MAX_CHARS = 12_000;

export function buildSpec(s: SubtaskSpecInput): string {
  const lines: string[] = ["# Sub-task", "", "## Goal", s.goal.trim(), ""];
  if (s.files?.length) lines.push("## Files to look at first", ...s.files.map((f) => `- ${f}`), "");
  if (s.context?.trim()) lines.push("## What the parent session already knows", s.context.trim(), "");
  const constraints = [
    "Work only inside the current repository.",
    "Do not change files outside those needed for the goal.",
    ...(s.constraints ?? []),
  ];
  lines.push("## Constraints", ...constraints.map((c) => `- ${c}`), "");
  if (s.acceptance?.length) lines.push("## Done when", ...s.acceptance.map((a) => `- ${a}`), "");
  lines.push("## Report", "End with a short summary: files changed, commands run and their result, anything left undone.");
  const spec = lines.join("\n");
  return spec.length > SPEC_MAX_CHARS ? spec.slice(0, SPEC_MAX_CHARS) + "\n[spec truncated]" : spec;
}

/** Paths named in a spec, used for floors on the sub-task (floors apply to L2 as well). */
export function specPaths(s: SubtaskSpecInput): string[] {
  return [...new Set((s.files ?? []).map((f) => f.replace(/^\.\//, "")))];
}
