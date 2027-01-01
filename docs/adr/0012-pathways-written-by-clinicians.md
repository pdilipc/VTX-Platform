# ADR 0012: Pathways are written by the authoring clinician

Status: accepted for development. Not approved for patient use.

## Decision
- The pathway list starts empty. A Pathway Author makes a pathway: name, purpose, what it collects, the check-in, the rules, the follow-up (CIFU) schedule and the safety tests. Virtual Ward and Sleep remain as examples, and their signed versions are unchanged.
- One pathway is one record in `authored_pathways`. Each save adds a version. Nothing is overwritten.
- Rules can be uploaded and downloaded as Excel or JSON, in the layout GoRules uses: one sheet for each table, headings in row 1, Description last.
- An upload changes nothing until the author accepts it. The author first sees which column goes where, which conditions would be lost, cells that were read differently from how they were typed, and cells the engine cannot read.
- The missing or impossible value check applies to every pathway and cannot be removed. The author's tests run beside checks that prove it.
- CIFU rows hold when, what is asked and the patient's message. After 72 hours with nothing received, the MDT coordinator gets a task (FR-40).

## Why our own Excel reader
The engine skips a cell it cannot read without saying so, so a typing mistake in an urgent row would hide that row. The editor's own import does not check for this. It also changes the case of field names, which stops a condition from matching, and its export fails on some step names. Its two buttons are hidden.

Files with formulas, dates, merged cells or repeated headings are refused, with the cell named.

## Not built yet
- Running the CIFU schedule for patients.
- Each patient's own thresholds in a written pathway.

## Added in session 7
- Three finished examples load on test systems only (`packages/mod-02-pathways/src/examples.ts`). They stay drafts. Their limits are not approved for care.
- The hosted demo runs the real API routes and SQL in the page instead of on a public server. The demo's releases are recorded but not written to a signed Git repository.

## Added in session 8
- **What may be missing.** A pathway with several stages meets patients whose later results do not exist yet. A rule column whose field starts with `canBeMissing.` names what may be missing for the patients in that row, or "Everything" for an answer that cannot wait, such as a red flag. The screen lists what was missing. An impossible value is never excused by a named item. Pathways that give an alert level (red, amber, green) do not have this. Without the column, a missing value holds the patient as before.
- **The sleep example is now the whole pathway** in VCL-CLIN-002A v2.9, with one result for each route. It replaces the Stage 3 table. It is a draft: the signed v2.9.1 is unchanged.

## Added in session 9: sending a written pathway to the CSO
- **The signature covers the whole pathway.** It is sent as a rule version that also carries everything besides the rules (`pathway_content`, with its own hash). The security key signs both hashes, the released file holds both, and a version whose rules or content no longer match does not run.
- **The server decides if it is ready.** It repeats the "what is left" checks, asks the engine about every cell, and runs the safety tests itself. All must pass.
- **Nobody who ever saved the pathway can sign it**, not only the last person.
- While the CSO has it, it cannot be edited. A returned version keeps its number. After a signed one, the next send starts the next minor version, and the signed one stays in use until then.
- The CSO sees the rules row by row, and the rest as plain lines (`describePathway`), with new and removed lines marked. A new setting for authors must be added there too, or it would be signed unseen. Box positions on the diagram are covered by the signature but not shown.
- A signed written pathway can run through the runtime route, for made-up patients only.
- The column additions are safe for databases that already exist.
