# ADR 0015: Verada Clinics staff can read pathways

Date: 1 Jan 2027. Status: accepted for the test version.

**Why.** Verada Health owns the pathways, and the API hid them from everyone else. Clinic roles such as the Respiratory Lead saw an error and an empty list, although clinicians help to write the pathways.

**Decision.** Staff of Verada Clinics with `rule:read` can open every pathway, the rules from Verada's documents and the check-in, including drafts, with the status shown. They cannot save, send, sign or return one. The CSO review queue stays closed to them. The list of reading organisations is in `rules-store.ts`. Any other organisation still sees nothing.

**Later.** When a second organisation joins, decide what it can read. It should probably be signed pathways only.

**Result columns with a dot in the id.** The rule editor shows those cells empty. `output-ids.ts` renames them for the editor only, so stored rules and signed hashes do not change.
