# ADR-0003: CSO sign-off, audit and storage

Status: proposed (MOD-10 S2), 31 Dec 2026. Covers FR-22 to FR-27, GOV-FR-01, US-08 (gate only), US-09, US-10.

## Decision
0. **The CSO links the hazard, not the author** (session 10, asked for by the product owner). The author says in plain words what could go wrong and how it is prevented. During the review the CSO links a hazard from the register or adds one, scored on the VTX-HAZ-004 scale. Nothing can be signed before that. This replaces the part of FR-20 and US-08 (VTX-FRD-004, VTX-SDB-004) where the author picks the hazard ID. Added hazards are numbered from HAZ-VTX-011, are never edited, and must also be entered in the VTX-HAZ-004 document.
   Session 12: the CSO is asked "What danger to the patient does this pathway control?" in plain words. HAZ-VTX-001, 007, 008 and 009 are dangers in the software, so no pathway can be linked to them. The split and the plain wording need the real CSO's confirmation. The Hazards page (`#/hazards`) works out from the live rules which dangers have a pathway in use, through the CSO's link and the hazard IDs on the safety tests of Verada's own pathways.
1. **The key signs the whole decision.** The WebAuthn challenge is the SHA-256 of a payload holding the graph hash, guardrail envelope, simulator report hash, hazard, attestation and the live version compared against. The envelope's own `jdmGraphSha256` covers the graph only, so an edited guardrail envelope or attestation would not be caught by it. The evidence is kept in the database and beside the release in `rules/sign-offs/`; `verifySignOffEvidence` re-checks it.
2. **The diff must not hide a change.** Rows, cells, row order, columns, table settings, other stages and connections are all reported. A test mutates every value, key and order in both released graphs and fails if any mutation is not shown.
3. **No self-approval covers every contributor**, not only the last person to save. Checked in the service and by a database trigger, by registration number.
4. **Enrolling a key needs a one-time code from a platform admin**, so a borrowed session cannot add its own key.
5. **Release is all or nothing.** The status change, evidence, audit entry and the signed Git commit and tag succeed together. A push failure afterwards is audited and shown. If the server dies between the Git commit and the database commit, an orphan tag remains and blocks that version until an engineer removes it.
6. **PostgreSQL with plain SQL, not Prisma.** The protections are triggers and partial indexes, which need SQL anyway. PGlite (PostgreSQL in WebAssembly) runs the same SQL for tests and local work.
7. **Node 22.** Node 20 reached end of life on 30 April 2026, and the WebAuthn library needs 22.

## Limits
- Staff sign-in is a stub. Sessions are in memory.
- Sign-off marks the version live in the database. The runtime that evaluates patients (MOD-02) and hot-swap (S3) do not read it yet.
- Removing the newest audit entries can only be detected against an outside copy of the last hash (S3).
- Imported releases keep their stated simulator result, which is not tied to a graph hash.

## Traceability
| Requirement | Test (apps/api/test/app.test.ts unless stated) |
|---|---|
| FR-22, US-09 | packages/rules-core/test/diff.test.ts; "CSO review" |
| FR-23, NFR-04 | "refuses anyone who worked on the draft"; "the database itself refuses" |
| FR-24 | "needs an attestation and an enrolled key" |
| FR-25, HAZ-VTX-001 | "rejects ... (401)"; "uses each challenge once"; "security key enrolment" |
| FR-26, HAZ-VTX-008 | "releases with a verified key"; "releases nothing when Git cannot write" |
| FR-27 | "return to draft" |
| FR-19 to FR-21, US-08 | "pre-CSO gate and database rules" |
| HAZ-VTX-009 | "keeps visiting HCAs out of governance". See ADR 0013 |
