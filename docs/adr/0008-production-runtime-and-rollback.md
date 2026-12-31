# 0008: Production runtime, decision stream and rollback

Status: accepted for development. MOD-10 session 3. Covers FR-28 to FR-32, US-11, US-12, Figure 6.

## Decisions
1. **The database says which version is live, and it is read for every evaluation.** A release or rollback takes effect on the next evaluation on every server. There is no cache to go stale and nothing to restart. An evaluation already running finishes on the version it began with and is recorded against it.
2. **A signature alone does not let a rule run.** Before each run VTX checks the graph against the hash the CSO signed, and that a passing safety suite was recorded for that exact graph. Virtual Ward EWS v1.0.0 and Sleep v2.9.1 have no such record and fail their safety cases, so they are blocked. The API answers 503, never "green". A graph that no longer matches its signature answers 500 `CRYPTOGRAPHIC_INTEGRITY_ERROR`.
3. **A Virtual Ward reading no rule judged still reaches a person.** It raises a data-quality hold alert to the people in the patient's plan (HAZ-VTX-006). Thresholds come from the saved plan, never from the caller.
4. **Decisions are saved before the record is written.** `rule_decisions` is append-only. If the patient record is down, the clinician still gets the result and VTX sends it again every minute with the same decision ID, so a real openEHR adapter must drop repeats of that ID.
5. **Decisions are not in the hash-chained audit log.** The chain admits one writer at a time, which would make patients wait for each other. Releases, rollbacks and blocked runs are in the chain.
6. **Rollback needs the CSO's security key and a reason.** The key signs both hashes and the reason. The swap and its audit entry are one transaction. Only an earlier release that could itself run may be restored. A withdrawn version returns only as a new signed version.
7. **The page asks for news every 3 seconds.** This keeps the API stateless. Move to server-sent events if that is too slow in use.

## Known limits
- The record is the development stub until EHRbase is connected. The template `vtx_rule_evaluation.v0` is a placeholder, not an agreed openEHR template.
- Git holds releases, not rollbacks. A database rebuilt from Git alone would not know about a rollback, so back up the database.
- The first corrected Virtual Ward and Sleep versions will have no safe version to go back to. A control that stops a rule without replacing it is needed before they go live.
- Requests come from signed-in staff and made-up patients (`SYN-`). Device and service sign-in is not built.
