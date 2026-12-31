# ADR 0010: Patient check-in

Date: 31 December 2026. Status: accepted for development. Module: MOD-02 session 5. Follows the OpenTeleHealth (OTH) questionnaire editor.

1. **A diagram.** Step types on the left, boxes joined by lines. Each box has a gear (settings) and a bin (delete, with undo). A first version as a long form was rejected by Vidhya. It uses React Flow at the version `@gorules/jdm-editor` already brings in.
2. **Step types:** measurement, text, question, multiple choice, score, wait. Each has a short name for the care team, wording for the patient and optional help text. Each answer has both wordings too.
3. **Branch on patient threshold** gives a measurement Red high, Amber high, Red low, Amber low, Normal and Skip. The pathway rule decides which, run on that one reading with the patient's own thresholds. No limits are typed into a check-in. High and low are found by trying every possible whole number against the rule. Dots the rule never uses are faded and need no line. An unjoined threshold dot follows Normal, and the rule still raises its alert.
4. **Severity is set by clicking a line:** green, amber or red. It can raise the result, never lower one from the rule. Threshold lines cannot be changed.
5. **Different from OTH, for safety:** every route must ask for every reading the rule needs, so "I feel fine" cannot skip one. A skipped reading is recorded as missing and the runtime gate holds the result.
6. **A repeat reading cannot lower the result by itself.** The cautious choice until the pathway author and CSO decide otherwise.
7. **No loops,** so a check-in always finishes. An arrow that would make one is refused.
8. **Every save is a new version** in an append-only table, with an audit entry. An unfinished draft can be saved. The server refuses a save over someone else's newer version.
9. **Readings no rule uses** (weight, temperature, blood sugar, peak flow, activity) go to the care team only. They cannot branch, because no rule has thresholds for them. Blood pressure is not there yet: it needs two numbers.
10. **Nothing can be published yet.** Wording and alerts are placeholders, there is no CSO step for a check-in, and there is no patient app.

Also in this session: a pathway cannot be submitted to the CSO while any step is off the route from start to end. It can still be saved.
