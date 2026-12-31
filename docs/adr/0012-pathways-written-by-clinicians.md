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
- Sending a written pathway to the Clinical Safety Officer. There is no route for it, so a written pathway cannot go live.
- Running the CIFU schedule for patients.
- Each patient's own thresholds in a written pathway.

## Added in session 7
- Three finished examples load on test systems only (`packages/mod-02-pathways/src/examples.ts`). They stay drafts. Their limits are not approved for care.
- The hosted demo runs the real API routes and SQL in the page instead of on a public server. The demo's releases are recorded but not written to a signed Git repository.
