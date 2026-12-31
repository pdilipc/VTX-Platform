import type { AuditEntry } from "@vtx/governance";
import { when } from "../api";
import { Card, Chip, Loading, Note, Title, useGet } from "../ui";

export function ReleasedRules() {
  const { data, error } = useGet<{ ruleId: string; semanticVersion: string; sha256: string }[]>("/rules/released");
  if (!data) return <Loading error={error} />;
  return (
    <div className="space-y-5">
      <Title sub="Each hash was checked against its CSO signature just now.">Live rules</Title>
      <Card><ul className="divide-y divide-line">{data.map((r) => <li key={r.ruleId} className="py-3"><b>{r.ruleId}</b> v{r.semanticVersion}<br /><code className="break-all text-xs text-soft">{r.sha256}</code></li>)}</ul></Card>
    </div>
  );
}

export function AuditLog() {
  const { data, error } = useGet<{ chain: { ok: boolean; entries: number; brokenAtSeq: number | null }; entries: (AuditEntry & { seq: number })[] }>("/governance/audit");
  if (!data) return <Loading error={error} />;
  const { chain, entries } = data;
  return (
    <div className="space-y-5">
      <Title sub="Append-only. Each entry is chained to the one before it.">Audit log</Title>
      {chain.ok ? <Note tone="ok">All {chain.entries} entries are intact.</Note> : <Note tone="bad">The chain breaks at entry {chain.brokenAtSeq}. Report this to the Clinical Safety Officer.</Note>}
      <Card className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
        <thead className="text-xs text-soft"><tr>{["No.", "Time", "Event", "Who", "About"].map((h) => <th key={h} className="p-2 font-medium">{h}</th>)}</tr></thead>
        <tbody>{entries.map((e) => (
          <tr key={e.seq} className="border-t border-line align-top"><td className="p-2">{e.seq}</td><td className="p-2 whitespace-nowrap">{when(e.atUtc)}</td>
            <td className="p-2">{e.type.replaceAll("_", " ").toLowerCase()} {e.priority === "HIGH" && <Chip tone="warn">High priority</Chip>}</td>
            <td className="p-2">{"system" in e.actor ? `System: ${e.actor.system}` : `${e.actor.name} (${e.actor.registration})`}</td>
            <td className="p-2 break-all">{Object.values(e.subject).join(" v")}</td></tr>
        ))}</tbody></table></Card>
    </div>
  );
}
