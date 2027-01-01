# ADR 0014: Patient list and patient page

Status: accepted for development, 1 Jan 2027

- `mdt_patients` holds a card for each patient: who they are, allergies, ReSPECT, pathways, care team, contacts and consent. Each save is a new version and nothing is overwritten. It stands in for PDS and the openEHR demographic record until MOD-09.
- Only NHS Numbers from the 999 test range are accepted, so a real patient cannot be added by mistake. Names cannot be checked that way, so the form says made-up patients only.
- Allergies cannot be left blank. "None known" is an answer.
- The list shows every patient that any record mentions, including those with no card yet. A new patient never receives a reference that old records already use.
- The level (Urgent, Review, No data, No open alert) comes from open alerts, tasks and MDT results. VTX does not say "stable", as the prototype does, because nothing monitors the patient until MOD-05.
- Opening a page is recorded once an hour for each person. The audit log holds the names of changed fields and never their values.
- Everyone who works in the MDT can open any patient in their organisation. Visiting staff can open a patient only while they have a visit to them, and see the card and that visit only.
- The prototype's Session, Care plans, Medicines, Mental Health and Rehab record tabs are left out until there are records behind them.
