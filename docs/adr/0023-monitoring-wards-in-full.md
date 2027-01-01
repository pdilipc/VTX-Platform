# ADR 0023: Monitoring wards in full

Date: 1 January 2027. Status: accepted for the MVP, sample data only.

## Decision
- `mdt_ward_events` still holds where a stay is (admitted, stepped down, accepted back). The new `mdt_ward_notes` holds what people write during it: the ward plan, daily reviews and the nurse's checks. Both can only be added to.
- Any nurse or lead who covers the patient's pathway may admit when the entry criteria are met. The ward lead gets an urgent task to review and write the plan within one hour.
- The lead of the heart failure and arrhythmia wards is always the cardiovascular lead, also for a patient from another pathway.
- Each stay has one open review task. Recording the review closes it and books the next round, in UK time. The task cannot be ticked off without a review.
- A review starts with empty return criteria and shows the last answer beside them, so yesterday's answer never becomes today's by itself.
- Return criteria inform the step-down. They do not block it: the ward lead decides and writes why.
- A patient with an open alert is admitted from the alert's SBAR step, not from the form.
- Going over a ward's limit gives a warning, not a refusal.

## To confirm with the clinical lead
Caseload limits (8, 6, 4, 6), entry and return criteria, one hour for the ward lead, review times at weekends, and who may step down with criteria not met.
