# Candidate rule graphs (NOT FOR CLINICAL USE)

Unsigned proposals. They have not been through the synthetic simulator suite,
hazard review or CSO sign-off, and must not be loaded by the runtime.

| Candidate | Fixes | Change |
|---|---|---|
| vtx-virtual-ward-ews-v1.0.1-candidate.jdm.json | S1 | `passThrough: true` on both decision tables, so telemetry reaches the ladder |
| vtx-sleep-pathway-v2.9.2-candidate.jdm.json | S1 | `passThrough: true` on all four decision tables, so vitals, labs and triage reach Stages 2 and 3 |

No thresholds, rows or outputs were changed. F1 (missing telemetry evaluated
as GREEN_STABLE) is still open in both: it needs a data-quality gate designed
by the pathway author and reviewed against HAZ-VTX-006.

To release: author opens a draft from the candidate in the editor, runs the
simulator suite, links HAZ-VTX-006, submits; CSO reviews and signs.
