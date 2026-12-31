import { useState, type ReactNode } from "react";
import { pathwayFor, unconnectedSteps, type RuleEngine, type SafetyReport } from "@vtx/mod-02-pathways";
import type { JdmGraph } from "@vtx/rules-core";
import { post, when, type Me } from "../api";
import { useGet } from "../ui";
import { draftKey, Workspace, type Governance } from "./index";
import { STATUS, versionLink, type VersionSummary } from "./Library";

interface Detail extends VersionSummary {
  jdmGraph: JdmGraph; safetyRationale: string | null;
  live: { semanticVersion: string; jdmGraph: JdmGraph } | null;
  feedback: { notes: string; returnedBy: { name: string }; returnedAt: string }[];
}

/** One version from the server: edit, save, test and submit (FR-13, FR-14, FR-17 to FR-21). */
export function StoredVersion({ me, engine, ruleId, version }: { me: Me; engine?: RuleEngine | undefined; ruleId: string; version: string }) {
  const { data, error, reload } = useGet<Detail>(`/pathways/${encodeURIComponent(ruleId)}/versions/${encodeURIComponent(version)}`);
  if (error) return <p className="pw-error" role="alert">{error}</p>;
  if (!pathwayFor(ruleId)) return <p className="pw-pad">This rule has no safety tests in the configurator, so it cannot be opened here. The CSO review screen shows its tables.</p>;
  if (!data) return <p className="pw-pad">Loading the rule…</p>;
  return <Loaded me={me} engine={engine} v={data} reload={reload} />;
}

function Loaded({ me, engine, v, reload }: { me: Me; engine?: RuleEngine | undefined; v: Detail; reload: () => Promise<void> }) {
  const pathway = pathwayFor(v.ruleId)!;
  const author = me.permissions.includes("rule:author");
  const open = v.status === "DRAFT" || v.status === "VERIFIED";
  const url = `/pathways/${encodeURIComponent(v.ruleId)}/versions/${encodeURIComponent(v.semanticVersion)}`;
  const [summary, setSummary] = useState("");
  const [hazard, setHazard] = useState("");
  const [rationale, setRationale] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const hazards = useGet<{ id: string; situation: string }[]>("/pathways/hazards").data;

  const act = async (fn: () => Promise<unknown>) => {
    setBusy(true); setProblem(undefined);
    try { await fn(); } catch (e) { setProblem((e as Error).message); } finally { setBusy(false); }
  };
  const save = (graph: JdmGraph) => act(async () => {
    const s = await post<VersionSummary>(`${url}/save`, { jdmGraph: graph, changeSummary: summary, openedSha256: v.jdmGraphSha256 });
    try { localStorage.removeItem(draftKey(pathway.key, v.jdmGraph)); } catch { /* storage is optional */ }
    setSummary("");
    if (s.semanticVersion === v.semanticVersion) await reload(); else location.hash = versionLink(s.ruleId, s.semanticVersion);
  });
  const verify = () => act(async () => { await post<SafetyReport>(`${url}/verify`); await reload(); });
  const submit = () => act(async () => { await post(`${url}/submit`, { hazardLogId: hazard, safetyRationale: rationale }); await reload(); });

  const governance: Governance = {
    next: (edited) => !author ? null
      : edited ? { label: open ? "Save draft" : "Save as a new draft" }
      : v.status === "DRAFT" ? { label: busy ? "Running…" : "Run safety tests", busy, act: verify }
      : v.status === "VERIFIED" ? { label: "Submit for CSO review" } : null,
    panel: (graph, edited, hash) => {
      let step: ReactNode;
      const loose = unconnectedSteps(graph);
      if (author && edited) step = (
        <form onSubmit={(e) => { e.preventDefault(); void save(graph); }}>
          <label>What did you change, and why?<textarea rows={3} value={summary} onChange={(e) => setSummary(e.target.value)} minLength={10} maxLength={2000} required /></label>
          <button className="pw-primary" disabled={busy || summary.trim().length < 10}>{open ? "Save draft" : "Save as a new draft"}</button>
        </form>
      );
      else if (author && v.status === "VERIFIED") step = (
        <form onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <label>Hazard this addresses<select value={hazard} onChange={(e) => setHazard(e.target.value)} required>
            <option value="" disabled>Choose a hazard</option>{hazards?.map((h) => <option key={h.id} value={h.id}>{h.id}: {h.situation}</option>)}
          </select></label>
          <label>Why is this change safe?<textarea rows={4} value={rationale} onChange={(e) => setRationale(e.target.value)} minLength={15} maxLength={4000} required /></label>
          <p className="pw-info">Submitting locks v{v.semanticVersion} until the CSO decides.</p>
          <button className="pw-primary" disabled={busy || loose.length > 0 || !hazard || rationale.trim().length < 15}>Lock and submit to CSO</button>
        </form>
      );
      else if (author && v.status === "DRAFT") step = <p className="pw-info">{v.evidenceProblem && v.verification ? "Fix the rule, save it and run the safety tests again. The failures are listed under Safety tests." : "Next, run the safety tests."}</p>;
      else step = <p className="pw-info">{v.status === "PENDING_CSO_REVIEW" ? "Locked while the Clinical Safety Officer reviews it." : open ? "Only a pathway author can change this draft." : "This version is locked."}{author && !open && " Any change you make here is saved as a new draft."}</p>;

      const tested = !edited && !!v.verification && v.verification.passedCases === v.verification.totalCases;
      return (
        <div className="pw-gov">
          <h2>Version record</h2>
          {v.feedback[0] && open && <p className="pw-caution"><b>Returned by {v.feedback[0].returnedBy.name}, {when(v.feedback[0].returnedAt)}:</b> {v.feedback[0].notes}</p>}
          <dl>
            <div><dt>Rule ID</dt><dd>{v.ruleId}</dd></div>
            <div><dt>Version</dt><dd>v{v.semanticVersion} <span className="pw-status" data-status={v.status}>{STATUS[v.status]}</span></dd></div>
            <div><dt>Saved by</dt><dd>{v.authoredBy.name} ({v.authoredBy.registration}), {when(v.authoredAtUtc)}</dd></div>
            <div><dt>Last change</dt><dd>{v.changeSummary}</dd></div>
            <div><dt>SHA-256 of {edited ? "your unsaved edit" : "this rule"}</dt><dd><code className="pw-hash">{hash}</code></dd></div>
          </dl>
          <h3>Before it can go to the CSO</h3>
          <ul className="pw-checks">
            <Check done={!edited}>All changes saved</Check>
            <Check done={!loose.length}>{loose.length ? `Connect or remove: ${loose.join(", ")}` : "Every step connected"}</Check>
            <Check done={tested}>{!edited && v.verification ? `${v.verification.passedCases} of ${v.verification.totalCases} safety tests passed on the server` : "Every safety test passed on the server"}</Check>
            <Check done={!edited && !!v.hazardLogId}>Linked to a hazard{v.hazardLogId && !edited ? `: ${v.hazardLogId}` : ""}</Check>
          </ul>
          {step}
          {problem && <p className="pw-error" role="alert">{problem}</p>}
        </div>
      );
    },
  };

  return <Workspace key={v.jdmGraphSha256} pathway={pathway} engine={engine} start={v.jdmGraph} label={`v${v.semanticVersion} · ${STATUS[v.status]}`} readOnly={!author}
    signed={v.live ? { version: v.live.semanticVersion, graph: v.live.jdmGraph } : undefined} governance={governance} />;
}

const Check = ({ done, children }: { done: boolean; children: ReactNode }) =>
  <li data-done={done}><span aria-hidden="true">{done ? "✓" : "○"}</span><span><span className="pw-sr">{done ? "Done: " : "To do: "}</span>{children}</span></li>;
