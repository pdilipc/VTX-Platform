# ADR-0011: MDT board, four tracks and clinician decision

Status: proposed (MOD-01 S4), 31 Dec 2026. Covers MDT-FR-03. Sleep pathway only.

## Decision
1. **The rule recommends, a clinician decides.** Tracks: 1 urgent, 2 COMISA stabilise first, 3 airway, 4 non-OSA. Nothing happens to a patient because of a recommendation alone.
2. **Agreeing takes one step. Anything else needs a reason**: another track, a track when the rule gave none, bringing the case back, or changing a decision.
3. **Only a clinician on the GMC or NMC register, on the sleep pathway and with a clear register check, records a decision.**
4. **The live signed rule is asked first.** When it is blocked or missing, the board says so and the team decides. In development only, made-up patients then get the unsigned candidate's answer, marked as a draft on every screen and in every record.
5. **A recommendation belongs to exact records.** A new result, a new assessment or a new live rule version replaces it. A decision made against an older one is refused, so nobody agrees with something they did not see.
6. **Answers the rule needs are entered on the case.** Each needs an answer or "Not known". Unknown goes to the rule as missing, never as normal, and it holds the case (HAZ-VTX-006).
7. **Records are only added.** Assessments, recommendations and decisions cannot be edited or deleted. A decision keeps the recommendation, rule version and hash, results, reason and clinician.
8. **Track 1 gets an owner at once**: an urgent task for a sleep physician, due in 4 hours. An urgent recommendation that is not followed is audited as high priority.
9. A case brought back joins the next Tuesday's pool with its records.
10. An urgent recommendation shows before the meeting too, on the list and the case.

## Needs a clinical decision
- Who may record the MDT decision. GMC or NMC for now, from the FRD's "accountable clinician". Pharmacists, therapists and physiologists cannot.
- Should a case be held at the Tuesday lock when its assessment is missing? The requirement names only the test results, so it is listed without a recommendation.
- Should an urgent recommendation create the urgent task by itself? For now the page asks staff to do it.

## Limits
- The signed Sleep v2.9.1 is blocked from running (S1), so no real recommendation is possible until a corrected version is signed.
- Questionnaires are typed in by staff until MOD-03.
- Attendance, chair and input before the meeting, as in the V3.1 prototype, are not built.
- Tracks 2 to 4 do not create follow-up work yet. That is session 5, handovers.

## Traceability
| Requirement | Test |
|---|---|
| MDT-FR-03 four tracks | apps/api/test/mdt.test.ts "shows Track %i..." |
| MDT-FR-03 override with reason | "records agreement in one step, and an override only with a reason" |
| Recommendation matches the records | "refuses a decision made on results that have since changed" |
| HAZ-VTX-006 | "holds when an answer is not known..."; packages/mod-01-mdt/test/tracks.test.ts "passes unknown answers..." |
| Unsigned rule never used on real patients | "never uses the draft for a patient who is not made up" |
| Accountable clinician | "lets only a GMC or NMC registered clinician..." |
