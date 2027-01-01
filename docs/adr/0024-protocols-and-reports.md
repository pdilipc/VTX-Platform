# ADR 0024: Protocols and reports

Date: 1 January 2027. Status: accepted for the MVP, sample data only.

## Decision
- The five protocols are text in `protocols-model.ts`, marked as draft and not signed. No code reads a number from them. A number that should drive an alert has to become a rule in MOD-02 and be signed in MOD-10.
- Beside each standard the page says what VTX does today: yes, in part, or not yet. This replaces the prototype's "Enforced by", which named rules that do not exist. The planned rule is kept as "Planned". Whoever changes a workflow updates that line.
- A patient's checks against a protocol come with the record. VTX marks a check as done only when the work for it was finished here.
- Every figure on Reports is counted from stored records when the page opens. A report with nothing to count says "No data yet" and why. The prototype's example figures are not copied.
- Reports hold counts, never names. The safety officer can read them for the tenant, and the care team for its own organisation. Visiting staff cannot.
- An example that was started again is not counted, because nobody finished it.
- An alert is placed in the chart by when its signal began. How fast it was answered is measured from when VTX raised it.
- The chart has one series, so it uses the brand colour, as in the prototype.

## Not done
Signing a protocol, a competency register, a quality control log, monthly reports by email.
