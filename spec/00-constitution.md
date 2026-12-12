# 00 Constitution (non-negotiables)

Source: TRP2 Week 1 brief, Final rubric, Interim rubric. Anything here is a hard rule for the spec and for every agent that writes code.

## Purpose
Build a model router for the Pi coding agent that Copperline's engineers can read, see and stop, and that proves on held-out SWE-rebench tasks what it saves and what it costs. If routing does not pay, the honest answer is the deliverable.

## Principles
- P1 Null hypothesis first. Assume routing adds nothing; let held-out data move us. Report where Best did worse than A.
- P2 Advice vs authority. Engines advise; the policy decides; floors clamp last.
- P3 Traceability. Every number in RESULTS.md follows from a file in runs/ or traces/. No file, no number.
- P4 Disclosure. Every known gap is in KNOWN_GAPS.md. An undisclosed gap found by grading caps every row at 3.
- P5 Minimal footprint. Assemble context only for sub-task specs. Leave Pi's context handling alone elsewhere.
- P6 Separation of tuning and evidence. Tuning runs never appear in RESULTS.md.

## Gates from the rubrics (restated so agents see them)
- A number with no run file or trace behind it scores zero. A fabricated number disqualifies.
- RESULTS.md must list every held-out id for A, B and Best, and report nothing else.
- Floors must hold in code; an engine answer must not be able to go below a floor.
- Every rule in POLICY.md must have code, and every rule in code must be in POLICY.md.
- Interim: fewer than three admitted scenarios caps every row at 3.

## Definition of done for any task
1. Acceptance tests pass. 2. Trace fields it touches are present. 3. The owner can explain it and say where it stops holding. 4. Spec updated if behaviour changed (CHANGELOG entry).
