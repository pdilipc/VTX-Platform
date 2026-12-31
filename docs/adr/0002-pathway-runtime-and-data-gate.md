# ADR-0002: Pathway runtime, browser engine and data-quality gate

Status: proposed (MOD-02 S1), 31 Dec 2026

## Decision
1. `packages/mod-02-pathways` runs a graph with an engine that is passed in. Node uses `@gorules/zen-engine`; the browser uses the WebAssembly build of the same version (2.1.12), so the configurator and the server run the same engine. Keep both versions pinned together.
2. The configurator evaluates unsigned candidates in the browser, on synthetic patients only. Live patient evaluation must go through the API with a signed envelope.
3. Data-quality gate (F1, HAZ-VTX-006). Missing or impossible inputs can never return a green tier or a routine track; they return HOLD. The gate never lowers an urgent result. It also returns HOLD when no rule row matches. It sits outside the signed graph and needs Clinical Safety Officer review.
4. The browser hashes with the rules-core code; `node:crypto` is replaced by a small shim in the portal build.

## Known rule gaps (safety cases that fail on purpose)
| Case | Gap |
|---|---|
| VW-14 | No Virtual Ward row for a low respiratory rate: 6 breaths/min returns GREEN_STABLE |
| SLP-15 | ESS 18 with bicarbonate 29.5: red-flag row is first, so the answer is "Rapid APAP/CPAP Setup", against the OHS row |
| SLP-16 | RBD1Q, cataplexy or IH flag with AHI 5 to 29.9 and ISI below 15: no row |
| SLP-17 | COPD with awake SpO2 above 94 and BMI below 30: no Stage 2 row, so no track |
| SLP-18 | Awake SpO2 93 to 94 without COPD, BMI below 30: no Stage 2 row, so no track |
| SLP-19 | AHI between 29.9 and 30: no row |
| SLP-20 | AHI below 5, ISI 15 or more, NOSE 30 or more: no row |

When a corrected rule covers one, remove its id from the expected list in `packages/mod-02-pathways/test/pathways.test.ts`.
