# ADR 0019: Pathways overview, worklists, 12-week cycles and ward stays

Date: 1 Jan 2027. Status: accepted for the test version.

- **Patients** opens on an overview with a card for each pathway, as in the V3.1 prototype, then one page for each pathway. **Services** holds the Medicines and Mental Health worklists. Every count is of real listed patients. The prototype's totals (51 patients, 11 in neurorehabilitation) include people it never names.
- **Worklist lines** come from the stored record, so the same facts are not typed twice.
- **Ward stays** are stored as events in `mdt_ward_events`: admitted, stepped down by the ward lead with a summary, accepted back by the pathway. The patient stays on the ward until the pathway accepts, and a task makes sure somebody does. Closing Arthur's alert with the ward plan admits him, with the deciding doctor as lead.
- **The 12-week cycle** is stored in `mdt_cycle_stages`. A move needs a reason. Nothing moves a patient by itself when the weeks run out.
- **Signed rules** are named on each pathway, with a link to the configuration. A pathway without signed rules says that clinicians decide. A person who may not read the rules sees no line, so nobody is told wrongly that there are none.
- **Who may do what** (to confirm with the clinical lead): the ward's own lead role steps down; a specialist nurse, pathway lead or virtual hub nurse on that pathway accepts back; the roles in `STAGE_ROLES` move a stage.
- **Left out:** the four tiles on the prototype's overview, because Today already shows them.
