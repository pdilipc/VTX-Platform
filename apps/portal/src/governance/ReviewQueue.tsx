import type { QueueItem } from "@vtx/governance";
import { when } from "../api";
import { Card, Chip, Loading, Title, useGet } from "../ui";

function List({ items, empty }: { items: QueueItem[]; empty: string }) {
  if (!items.length) return <p className="mt-3 text-sm text-soft">{empty}</p>;
  return (
    <ul className="mt-3 divide-y divide-line">
      {items.map((r) => (
        <li key={`${r.ruleId}@${r.semanticVersion}`} className="py-3">
          <a className="font-semibold text-plum-600 underline underline-offset-2" href={`#/reviews/${encodeURIComponent(r.ruleId)}/${r.semanticVersion}`}>{r.name ?? r.ruleId} v{r.semanticVersion}</a>
          <span className="ml-2 text-sm text-soft">{r.liveVersion ? `replaces live v${r.liveVersion}` : "first release"}</span>
          {r.hazardLogId && <span className="ml-2"><Chip>{r.hazardLogId}</Chip></span>}
          <p className="mt-1 text-sm">{r.changeSummary}</p>
          <p className="mt-1 text-xs text-soft">{r.authoredBy.name} ({r.authoredBy.registration}){r.submittedAtUtc && ` · submitted ${when(r.submittedAtUtc)}`}</p>
        </li>
      ))}
    </ul>
  );
}

export function ReviewQueue() {
  const { data, error } = useGet<QueueItem[]>("/governance/reviews");
  if (!data) return <Loading error={error} />;
  const waiting = data.filter((r) => r.status === "PENDING_CSO_REVIEW");
  return (
    <div className="space-y-5">
      <Title sub="Rule versions waiting for a Clinical Safety Officer.">CSO review queue</Title>
      <Card><h2 className="font-semibold">Waiting for sign-off ({waiting.length})</h2><List items={waiting} empty="Nothing is waiting for review." /></Card>
      <Card><h2 className="font-semibold">Drafts, not submitted</h2><p className="mt-1 text-sm text-soft">You can compare these with the live rule. They cannot be signed.</p>
        <List items={data.filter((r) => r.status !== "PENDING_CSO_REVIEW")} empty="No drafts." /></Card>
    </div>
  );
}
