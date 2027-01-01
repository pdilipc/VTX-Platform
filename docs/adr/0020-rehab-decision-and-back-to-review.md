# ADR 0020: The rehab decision, and going from Urgent back to Review

Date: 1 Jan 2027. Status: accepted for the test version.

- **Rehab decision** follows the V3.1 prototype: Episode, Lead, Technician, Readiness, Report. Each step is a stored event in `mdt_rehab_events` and one task that one person holds, as in the care loop (ADR 0017). It starts when the alert gets a plan, and replaces the plain task of S17 to S20. A demo saved earlier is moved over when it is opened.
- **A pause** becomes a daily restart check. When every restart criterion is met, the question goes back to the lead. VTX does not restart therapy by itself.
- **Readiness limits** (37.8 °C, BP 180/100 and 200/110, fatigue above 6) are the prototype's and not confirmed by the clinical lead. They show a warning and ask for a written reason. They do not stop the session. What the lead decided does: after "Continue, modified" a full session is refused.
- **The report and a deferral** each give the lead a task, so neither is only filed.
- **Urgent back to Review** needs a reason with evidence. If the latest NEWS2 is medium or high, or any single part scores 3, a doctor co-signs and the alert stays Urgent until then. A recheck is due within 1 hour. If the patient still scores, the alert is Urgent again. The loop cannot be closed while a co-sign or a recheck is open.
- **The co-signer** is the virtual ward doctor. The prototype also offers a shift senior. VTX has no such role yet.
