# ADR 0005: Saving, testing and submitting pathways

Date: 31 December 2026. Status: accepted for development. Module: MOD-02, on top of MOD-10's governance (ADR 0003).

1. **Versions.** Saving over an open draft keeps its version number. Saving from a locked version (signed, waiting for the CSO or replaced) starts a new draft at the highest patch version plus one. A signed rule is never edited.
2. **No silent overwrite.** The browser sends the SHA-256 of the graph it opened. If the stored graph has changed since, the save is refused (`CHANGED_SINCE_OPENED`).
3. **Test results come only from the server.** The browser asks for a run and cannot send results. The browser's own run is for quick feedback.
4. **Any save clears the earlier test result.** Submission needs every case to pass on the exact graph saved, and a written rationale. The hazard is linked later by the CSO (see ADR 0003).
5. **Node types are limited on the server** to input, output, decision table, expression and switch. A graph with a JavaScript function node, or one that calls another decision, is refused.
6. **Guardrail limits are not taken from the browser.** They carry over from the opened version.
7. The portal lists `@gorules/zen-engine-wasm` directly so that the dev server can load it. Keep it at the version `@gorules/jdm-editor` uses.
