# VTX Platform

Monorepo for the VTX coordination platform (Verada Health Ltd). Tenant 1: Verada Clinics Ltd.

Class IIa SaMD under development (IEC 62304 Class B, DCB0129). Not for clinical use.

## Layout
```
apps/api          Fastify API. Verifies every signed rule at start-up (fail closed).
apps/portal       Staff portal (React + Vite), Verada plum palette.
packages/rules-core  Canonical hash, editor normaliser, envelope integrity check.
packages/contracts   Shared types: patient escalation plan (MOD-01) <-> rules runtime (MOD-02), EHR adapter.
packages/ui       Design tokens (plum palette, reserved clinical status colours).
rules/released    CSO-signed .vtx.json envelopes. Read-only; CSO code-owner review.
rules/drafts      Unsigned candidate graphs. Never loaded by the runtime.
docs/adr          Architecture decisions.
```

## Run
```
corepack enable          # once, gives you pnpm
pnpm install
pnpm build
pnpm test
pnpm verify:rules        # checks the signed hashes
pnpm --filter @vtx/api dev      # API on :3000
pnpm --filter @vtx/portal dev   # portal on :5173
```
Node 20 or later.

## Known clinical defects in the signed rules (tests mark them `it.fails`)
- **S1** In both signed graphs, decision tables drop their inputs (`passThrough` is false), so later stages never see the data. VW EWS v1.0 returns GREEN_STABLE for SpO2 92 or RR 28; Sleep v2.9.1 never reaches Stage 2 or 3. Candidates with the fix are in `rules/drafts/` and need simulator runs and CSO sign-off.
- **F1** Missing telemetry is evaluated as GREEN_STABLE (HAZ-VTX-006). Open in both.
