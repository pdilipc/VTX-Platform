# ADR-0004: MDT team directory and queue routing

Status: proposed (MOD-01 S1), 31 Dec 2026. Covers MDT-FR-01.

## Decision
1. **The directory decides who can be given work.** A person needs the role, the pathway, a portal sign-in, a clear and current register check, and to be on duty. Otherwise the work is not offered to them.
2. **A person records each register check.** VTX checks the number's format, not the register. Nobody can check or edit their own entry. A check lasts up to 12 months, and changing the roles or number clears it.
3. **Pharmacists are registered with the GPhC.** MDT-FR-01 lists only GMC, NMC and HCPC, none of which registers pharmacists. For the prescriber role, the checker confirms the Independent Prescriber annotation.
4. **Routing picks the available person with the fewest open tasks**, then whoever was given work longest ago. It chooses who is asked. It makes no clinical decision, and the person must accept.
5. **Work is never without a visible state.** With no suitable person it is marked "No cover" and shown to the coordinator; it is never passed to an unsuitable role. It is routed again when cover changes, and by a one-minute sweep.
6. **Accepted work is never moved automatically.** If the owner goes off duty, it is flagged, and a colleague with the role can take it or the coordinator can move it.
7. **Duty always has an end** (24 hours at most), so nobody stays on duty by accident. A rota can replace this later.
8. **The audit log holds ids only.** Task titles, notes and reasons stay on the task, because audit entries can never be corrected.
9. Tables are created by this package. The database refuses deletion, reopening, completion without acceptance, and a change of patient, episode or role.

## Limits
- Response times are not set here: the person creating a task enters the due time. Acknowledgement times and overdue escalation come with handovers.
- Tasks carry patient and episode references only. Person and episode records are not built, and nothing is written to the EHR adapter yet.
- `ON_CALL` in the escalation contract has no matching directory role.
- A person who belongs to several organisations sees only the first.

## Traceability
| Requirement | Test |
|---|---|
| MDT-FR-01 directory and registration | packages/mod-01-mdt/test/routing.test.ts; apps/api/test/mdt.test.ts "team directory" |
| MDT-FR-01 queue routing | apps/api/test/mdt.test.ts "queue routing" |
| HAZ-VTX-009 visiting staff see only their own visits (ADR 0013) | "lets a healthcare assistant work their own visits and refuses everything else" |
| HAZ-VTX-008 traceability | "audits every step without patient free text" |
