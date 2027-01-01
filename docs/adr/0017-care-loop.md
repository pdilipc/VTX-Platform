# ADR 0017: The care loop is the chain of custody

Date: 1 Jan 2027. Status: accepted for the test version.

- **Shape.** Eight steps from the V3.1 prototype: EWS signal, Nurse, HCA, Bloods, SBAR, GP, Pharmacy, Ack. The ring on the patient's page replaces the written log as the chain of custody. The log stays on the Activity tab. This replaces the "Chain of custody" part of ADR 0016.
- **Record.** `mdt_loop_events` holds one row for each step, with who did it and when. Rows cannot be changed. The picture is worked out from the rows, so the two cannot disagree.
- **One holder.** Each step is a normal task (`mdt_tasks.loop_step`), so routing, duty, register checks and overdue warnings work as before. Finishing a step hands out the next one in the same transaction. It can only be finished on the patient's page.
- **People decide.** VTX adds up NEWS2 (RCP 2017) from the readings typed in. It does not judge bloods, admit anyone or choose a plan. The prototype's E1 to E6 numbers are not in force.
- **999.** It can be recorded at any step until the GP's plan is in place. The remaining steps are marked as not needed, and the nurse acknowledges the handover. VTX does not make the call.
- **Plan.** Acknowledging the plan hands out its staff checks as tasks. Home kit and Dozee checks are listed with the words "VTX does not track this one yet".
- **Visiting staff** see the loop only while they hold a step: the instructions, the form, and messages to them or to everyone.
- **Demo.** Only Arthur has a loop. The example answers, "carry on as" and "start again" buttons exist only for him, and the server accepts the last two only with demo sign-in.
- **Not built yet.** The second ring for the rehab decision, and de-escalation with a co-sign.
