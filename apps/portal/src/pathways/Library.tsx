import { useState } from "react";
import { pathwayFor } from "@vtx/mod-02-pathways";
import type { Me } from "../api";
import { useGet } from "../ui";

export type Status = "DRAFT" | "VERIFIED" | "PENDING_CSO_REVIEW" | "APPROVED_ACTIVE" | "SUPERSEDED";
export interface VersionSummary {
  ruleId: string; semanticVersion: string; status: Status; name: string | null;
  authoredBy: { name: string; registration: string }; authoredAtUtc: string; changeSummary: string; hazardLogId: string | null; jdmGraphSha256: string;
  verification: { totalCases: number; passedCases: number } | null; evidenceProblem: string | null;
}
export const STATUS: Record<Status, string> = {
  DRAFT: "Draft", VERIFIED: "Tests passed", PENDING_CSO_REVIEW: "Waiting for CSO", APPROVED_ACTIVE: "Signed", SUPERSEDED: "Replaced",
};
export const versionLink = (ruleId: string, version: string) => `#/pathways/${encodeURIComponent(ruleId)}/${encodeURIComponent(version)}`;

/** Pathway library (FR-06, FR-07, FR-09; Figure 2). */
export function Library({ me }: { me: Me }) {
  const { data, error } = useGet<VersionSummary[]>("/pathways");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  if (error) return <p className="pw-error" role="alert">{error}</p>;
  if (!data) return <p className="pw-pad">Loading the pathway library…</p>;
  const q = search.trim().toLowerCase();
  const rows = data.filter((v) => (!status || v.status === status)
    && [v.ruleId, v.name, v.hazardLogId, v.jdmGraphSha256, v.authoredBy.name, v.changeSummary].some((t) => t?.toLowerCase().includes(q)));
  const author = me.permissions.includes("rule:author");
  const action = (v: VersionSummary) => !author || !pathwayFor(v.ruleId) ? "View"
    : { DRAFT: "Edit draft", VERIFIED: "Submit for review", PENDING_CSO_REVIEW: "View (locked)", APPROVED_ACTIVE: "Edit as new draft", SUPERSEDED: "Edit as new draft" }[v.status];
  return (
    <div className="pw-work">
      <header>
        <h2>Signed and candidate rules</h2>
        <p className="pw-meta">Every version of the rules from Verada's own documents. <a className="pw-inline" href="#/pathways/ward-check-in">Open the Virtual Ward check-in</a></p>
      </header>
      <div className="pw-filters">
        <label><span className="pw-sr">Search</span><input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search" /></label>
        <label><span className="pw-sr">Status</span><select value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">Status: all</option>{Object.entries(STATUS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
        </select></label>
      </div>
      <div className="pw-scroll">
        <table>
          <thead><tr><th>Pathway</th><th>Version</th><th>Status</th><th>Safety tests</th><th>Last saved by</th><th><span className="pw-sr">Action</span></th></tr></thead>
          <tbody>
            {rows.map((v) => (
              <tr key={`${v.ruleId}/${v.semanticVersion}`}>
                <td><b>{v.name ?? v.ruleId}</b>{v.name && <small>{v.ruleId}</small>}</td>
                <td className="pw-nowrap">v{v.semanticVersion}</td>
                <td className="pw-nowrap"><span className="pw-status" data-status={v.status}>{STATUS[v.status]}</span></td>
                <td className="pw-nowrap">{v.verification ? `${v.verification.passedCases} of ${v.verification.totalCases}` : "Not run"}</td>
                <td>{v.authoredBy.registration === "UNATTRIBUTED" ? "Not recorded" : v.authoredBy.name}</td>
                <td className="pw-nowrap"><a className="pw-open" data-main={author && (v.status === "DRAFT" || v.status === "VERIFIED")} href={versionLink(v.ruleId, v.semanticVersion)}>{action(v)}<span className="pw-sr"> {v.ruleId} v{v.semanticVersion}</span></a></td>
              </tr>
            ))}
          </tbody>
        </table>
        {!rows.length && <p>No pathway matches.</p>}
      </div>
    </div>
  );
}
