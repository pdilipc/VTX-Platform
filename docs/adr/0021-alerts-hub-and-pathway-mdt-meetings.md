# ADR 0021: Alerts hub and pathway MDT meetings

Date: 1 Jan 2027. Status: accepted for the test version.

- **Alerts hub** has one row for each patient, as in the V3.1 prototype. It reads the same levels and tasks as the patient list, so the two can never disagree. It shows the pathways a person covers, and says how many patients elsewhere need action.
- **"Stable" is "No open alert",** because VTX never calls a patient stable. **"Notes outstanding" is "Overdue",** because VTX accepts no finished step without its note.
- **Shifts** change at 08:00 and 20:00 UK time, as in the prototype.
- **Meetings:** Neurorehabilitation, Respiratory and Cardiovascular, one a week. The sleep MDT keeps its own page, because it has results that must be complete before a case is listed.
- **An agenda item is a list of stored steps** in `mdt_meeting_events`: listed, question, input, ready, outcome. Nothing is changed or deleted. The database allows one outcome for each item.
- **Who does what:** anyone in the care team may list a patient or ask a question. Only the role that was asked may give that input. Only the chair records the outcome, and only after seeing everything added so far.
- **Actions** become tasks for the named owner through the usual routing. If the owner is off duty, a colleague with the same role may be offered it, and the outcome shows who has it now.
- **Endorse or override the GP plan** is offered only when the GP has given one in the care loop. Otherwise the choice is to agree or change the current plan.
- **Defer** moves the patient, with everything said so far, to the next weekly meeting. VTX adds that meeting if it does not exist.
- **After the agenda closes** a new patient goes on the next one.
- Not built: a page to set up or move a meeting, apologies and quorum, listing by a rule or a due plan review. A live clinic needs the first of these.
