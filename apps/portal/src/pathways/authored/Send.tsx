import { useState } from "react";
import { when } from "../../api";
import { useGet } from "../../ui";
import type { SendForm, SentForReview, Stored } from "./store";

export const statusOf = ({ review: r, version }: Stored): { label: string; state?: string } =>
  r?.state === "WITH_CSO" ? { label: "With the CSO", state: "PENDING_CSO_REVIEW" }
    : r?.state === "RETURNED" ? { label: "Returned by the CSO", state: "RETURNED" }
    : r?.state === "SIGNED" && r.same ? { label: `Signed v${r.semanticVersion}`, state: "APPROVED_ACTIVE" }
    : { label: `Draft ${version}` };

/** One line at the top of the pathway: where it stands with the CSO. */
export function ReviewState({ review: r }: { review: SentForReview | null | undefined }) {
  if (!r) return null;
  const at = r.at ? when(r.at) : "";
  if (r.state === "RETURNED" && r.feedback) return <p className="pw-caution" role="status"><b>Returned by {r.feedback.returnedBy.name}, {when(r.feedback.returnedAt)}:</b> {r.feedback.notes}</p>;
  if (r.state === "WITH_CSO") return <p className="pw-info" role="status">Sent to the Clinical Safety Officer as v{r.semanticVersion} on {at}. It cannot change until they sign it or return it.</p>;
  if (r.state === "STOPPED") return <p className="pw-caution" role="status">v{r.semanticVersion} was stopped. {r.live ? `v${r.live} is the signed version in use.` : "No version is in use."}</p>;
  return <p className="pw-info" role="status">{r.same ? `v${r.semanticVersion} was signed on ${at}. If you change it, v${r.semanticVersion} stays in use until the Clinical Safety Officer signs the new version.` : `v${r.semanticVersion} is signed and in use. This draft has changes that are not signed yet.`}</p>;
}

/** Shown once nothing is left to do and everything is saved. */
export function Send({ first, onSend }: { first: boolean; onSend: (f: SendForm) => Promise<void> }) {
  const hazards = useGet<{ id: string; situation: string }[]>("/pathways/hazards").data;
  const [f, setF] = useState<SendForm>({ hazardLogId: "", safetyRationale: "", changeSummary: "" });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const ready = f.hazardLogId && f.safetyRationale.trim().length >= 15 && (first || f.changeSummary.trim().length >= 10);
  return (
    <form className="pw-send" onSubmit={(e) => { e.preventDefault(); setBusy(true); setProblem(undefined); onSend(f).catch((x: Error) => { setProblem(x.message); setBusy(false); }); }}>
      <h3>Send to the Clinical Safety Officer</h3>
      {!first && <label>What changed?<textarea rows={2} required minLength={10} maxLength={2000} value={f.changeSummary} onChange={(e) => setF({ ...f, changeSummary: e.target.value })} /></label>}
      <label>Main hazard it must guard against<select required value={f.hazardLogId} onChange={(e) => setF({ ...f, hazardLogId: e.target.value })}>
        <option value="" disabled>Choose a hazard</option>{hazards?.map((h) => <option key={h.id} value={h.id}>{h.id}: {h.situation}</option>)}
      </select></label>
      <label>Why is it safe?<textarea rows={3} required minLength={15} maxLength={4000} value={f.safetyRationale} onChange={(e) => setF({ ...f, safetyRationale: e.target.value })} /></label>
      <p className="pw-meta">VTX runs every safety test again, then locks the pathway until they decide. Nobody who worked on it can sign it.</p>
      {problem && <p className="pw-error" role="alert">{problem}</p>}
      <button className="pw-primary" disabled={busy || !ready}>{busy ? "Running the safety tests…" : "Send to CSO"}</button>
    </form>
  );
}
