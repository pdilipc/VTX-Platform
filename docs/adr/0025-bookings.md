# ADR 0025: Visits and recoveriX sessions are bookings that hold people, places and kit

Date: 1 January 2027. Status: accepted for the MVP, sample data only. The checks before a session still need the clinical lead.

## Context

The prototype has a technician's week (M. Clarke, supervised by Dr L. Osei) and a session screen. Home visits by the healthcare assistant were tasks with a due time but no start time, so two visits could be promised for the same half hour.

## Decision

- A booking holds a person, a patient, a place and any kit for a time. VTX refuses a booking when one of them is taken, and says by what. It also looks at planned rehab sessions and MDT meetings.
- A booking can come from a task. It then follows the owner of the task and ends with it. Cancelling the booking leaves the task open, because the work is still needed.
- Bookings are kept as events in `mdt_booking_events`, which cannot be changed or deleted. A move or a cancellation needs a reason.
- A session cannot start while the patient has an open alert, or while the pathway lead has paused the sessions or has not decided. It can only be deferred.
- The prototype's limits before a session (for example blood pressure 180/100) are shown as a caution. They do not decide. The clinician chooses and writes why.
- Each session report becomes a task for the pathway lead, due in two working days.
- Visiting staff see only their own visits, and can open a patient's page on the day of the visit.

## Consequences

- The numbers of kits and rooms are made up until Verada gives the real register.
- There is no travel time between visits.
- Bookings in one organisation are written one at a time (a database lock), so two people cannot take the same slot at the same moment.
