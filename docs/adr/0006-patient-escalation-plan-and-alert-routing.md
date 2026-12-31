# ADR-0006: Patient escalation plan and alert routing

Status: proposed (MOD-01 S2), 31 Dec 2026. Covers US-14, FR-36, spec story E3.2, HAZ-VTX-003.

## Decision
1. **The plan supplies inputs to the signed rule and never edits it.** The rule decides the tier. The plan decides who is asked, in what order and how fast.
2. **Unsafe thresholds are not saved.** The limits are read from the live signed rule. An attempt outside them returns OUT_OF_BOUNDS_BLOCKED_ESCALATE_MD, is audited as high priority, and leaves the current plan in place. The rule's own guardrail remains a second check.
3. **Both thresholds or neither**, because the signed rule treats one alone as out of bounds.
4. **Only a virtual ward doctor with a clear register check sets a plan.** Each save is a new version with a reason and a review date. Versions cannot be edited or deleted.
5. **Every tier has contacts, asked in order.** Each has a number of minutes to accept. The next is asked when time runs out, or at once when nobody in that role can take it. After the last contact the alert stays open and the coordinator sees it.
6. **The times must fit the signed rule's limits**: red 2 hours, amber 4 hours. Red must include the ward doctor, and a clinician is always asked first.
7. **A patient with no plan still gets an alert**, through default contacts, and the alert says so.
8. **A milder or equal reading joins the open alert; a worse one is a new alert.** The newest reading is always shown.
9. **An alert cannot be cancelled.** A clinician accepts it and records what was done.

## Needs a clinical decision
- The time limit for a hold (missing reading). The signed rule gives none; 4 hours is used for now.
- The default contacts and times for a patient with no plan.
- Who "on call" is. `ON_CALL` is in the contract but cannot be chosen.

## Limits
- **No live readings.** The signed Virtual Ward v1.0 returns green for everyone (S1), so nothing evaluates patients. A development-only route tries made-up readings on the unsigned candidate.
- VTX shows alerts in the portal only. It does not ring, text or page anyone.
- The server checks response times once a minute.
- The record is an in-memory stub until MOD-09, so compositions are lost on restart. Plans and alerts are kept in the database.
- An overdue plan review is shown, and the plan stays in force.

## Traceability
| Requirement | Test |
|---|---|
| US-14, FR-36 limits | packages/mod-01-mdt/test/limits.test.ts "CSO guardrail"; apps/api/test/mdt.test.ts "blocks unsafe thresholds" |
| US-14 individual thresholds | "the same reading gives a different tier with and without the plan" |
| HAZ-VTX-006 missing data | "a missing reading is a hold, never green" |
| Escalation in order and in time | "asks the first contact, then the next..."; "stops passing it on once accepted" |
