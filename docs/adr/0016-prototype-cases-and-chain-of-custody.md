# ADR 0016: The prototype's cases, and the chain of custody

Date: 1 Jan 2027. Status: accepted for the test version.

- **Cases.** The 23 people in the V3.1 prototype are the demo patients. Their text and numbers are the prototype's (`apps/api/src/demo-records.ts`). Dates move so that the prototype's 6 December is the day the data is first loaded.
- **Record.** `mdt_patient_records` holds what other systems would send: readings, medicines, therapy, scores. It is versioned and stands in for openEHR until MOD-09. VTX shows it and runs no rule on it.
- **Example plan.** Arthur's E1 to E6 and the other example rules are shown and marked "Not confirmed, and not in force". They live in the record and not in `mdt_escalation_plans`, so no alert can come from them.
- **Flag.** Urgent, Review or No data on these patients is part of the test data. It is tied to an episode and goes when the episode ends.
- **Chain of custody.** For each episode: every step from the first reading to the outcome, and who was responsible after it. Steps taken in VTX are read from the audit log. If an open episode has no open work, the page says that nobody is responsible. An episode ends with a written outcome, and only when nobody still has work on it.
- **Roles.** Pathway lead (GMC) and mental health practitioner (HCPC, NMC or GMC) were added, and seven pathways. The clinical lead should confirm the registers.
- **Browsers that already hold a demo.** The new data is added once. Saved pathways stay. Cards and work that earlier versions made up for these patients are replaced, unless somebody changed the card.
