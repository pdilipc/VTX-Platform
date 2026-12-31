# ADR-0007: Tuesday 12:00 MDT readiness lock

Status: proposed (MOD-01 S3), 31 Dec 2026. Covers MDT-FR-02 and the readiness control of HAZ-VTX-006. Sleep pathway only.

## Decision
1. **The gate checks that results are present and usable. It never judges them.** Missing, null, impossible or poor-quality results hold the case. Nothing defaults to normal.
2. **Required:** BMI, AHI, ODI, awake SpO2 and ferritin, plus venous bicarbonate when BMI is 30 or more or awake SpO2 is 94% or below. BMI is required because without it nobody can tell whether bicarbonate is needed.
3. **The lock is 12:00 UK time every Tuesday**, summer and winter. Something recorded at 12:00:00 or later is for the next week.
4. **A locked list cannot be changed or overridden.** The database refuses it. Each entry keeps the results as they were. A result recorded later is flagged beside the entry.
5. **A held case stays in the pool** and is tried again the next Tuesday.
6. **Each gap becomes a task** for a sleep physiologist (sleep study, SpO2, BMI) or a phlebotomist (bloods). The task closes when the results are in. Nobody can close it by hand.
7. **A hold never delays an urgent patient.** Anyone in the MDT can ask for an urgent review, due in 4 hours. The page prompts for it at the values the draft sleep rule marks for action within 2 hours: awake SpO2 92% or below, or bicarbonate over 27.
8. **Results are never edited.** A new entry replaces the old one, which is kept. An older test date is refused unless it is marked as a correction.
9. The lock runs once a minute and whenever the list is opened, and catches up if the server was off at 12:00.

## Needs a clinical decision
- AHI and ODI: the requirement says "AHI/ODI". Both are required for now.
- Bicarbonate at SpO2 94% or below: the requirement names only BMI 30 or more. The draft rule also asks for it at 92% or below, and at 94% or below with COPD. VTX does not record COPD here, so it asks for everyone at 94% or below.
- How old a result may be. There is no limit yet. The date is always shown.
- Which professional register sleep physiologists and phlebotomists must be on. None is required yet.
- The 4 hours for an urgent review, given that the draft rule says 2 hours for these values.

## Limits
- Results are typed in by staff. There is no laboratory or device feed until MOD-09.
- The prompt values come from an unsigned draft rule.
- Meetings, attendance, the four tracks and decisions are session 4.
- A task is visible in the portal only. VTX does not send messages.

## Traceability
| Requirement | Test |
|---|---|
| MDT-FR-02 mandatory results | packages/mod-01-mdt/test/readiness.test.ts "completeness gate" |
| MDT-FR-02 Tuesday 12:00 | "Tuesday 12:00 UK time"; apps/api/test/mdt.test.ts "lists the complete case...", "puts a case added at 12:00..." |
| MDT-FR-02 hold routing | "sends each gap to the right department..." |
| HAZ-VTX-006 never normal by default | "holds when %s is missing, null, not usable or impossible"; "A poor signal is not a result" |
| Locked list is kept | "keeps the locked list as it was and shows what changed since" |
| Urgent patients | "does not let a hold delay an urgent patient" |
