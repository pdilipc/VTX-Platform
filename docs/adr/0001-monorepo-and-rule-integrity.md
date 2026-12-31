# ADR-0001: Monorepo, canonical rule hash, and editor normalisation

Status: proposed (MOD-10 S1), 31 Dec 2026

## Decision
1. One pnpm + Turborepo monorepo for all VTX modules.
2. Signed rules live in `rules/released/` as `.vtx.json` v1.2 envelopes. CI fails if any graph does not match its `jdmGraphSha256`; the API refuses to start on a mismatch.
3. Canonical hash: recursive key sort, compact JSON, UTF-8, SHA-256, `sha256:` prefix (matches both released envelopes).
4. Drafts are compared using a normalised hash that strips jdm-editor default fields (finding R1). The signature itself is always over the graph exactly as stored.
5. Patient-level escalation thresholds (MOD-01) are inputs to signed pathway rules (MOD-02), never edits to them. Contract in `packages/contracts`.
6. The EHR is behind `EhrAdapter`; Phase A uses an in-memory fake, EHRbase later.
