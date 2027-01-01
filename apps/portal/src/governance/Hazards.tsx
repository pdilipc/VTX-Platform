import { plainly, type Hazard } from "@vtx/governance/hazards";
import type { ProductionRule, QueueItem } from "@vtx/governance";
import { pathwayFor } from "@vtx/mod-02-pathways";
import { Card, Chip, Loading, Title, useGet, type Tone } from "../ui";
import { band } from "./HazardLink";

interface Control { key: string; href: string; name: string; detail: string; state: "running" | "stopped" | "waiting" }
const STATUS: Record<Control["state"] | "none", [Tone, string]> = {
  running: ["ok", "Pathway in use"], stopped: ["warn", "Signed, but not in use"], waiting: ["warn", "Waiting for CSO"], none: ["bad", "No pathway yet"],
};

/** The danger the CSO chose, and the ones Verada's own pathways test for. */
const controls = (ruleId: string, linked: string | null) => new Set([linked, ...(pathwayFor(ruleId)?.cases ?? []).map((c) => c.hazardId)]);
const href = (ruleId: string, version: string) => `#/reviews/${encodeURIComponent(ruleId)}/${version}`;

/** What covers each danger to a patient, worked out from the live rules each time. */
function controlsOf(id: string, rules: ProductionRule[], queue: QueueItem[]): Control[] {
  return [
    ...rules.flatMap(({ ruleId, name, live }): Control[] => live && controls(ruleId, live.hazardLogId).has(id) ? [{
      key: ruleId, href: href(ruleId, live.semanticVersion), name: `${name ?? pathwayFor(ruleId)?.name ?? ruleId} v${live.semanticVersion}`, state: live.runProblem ? "stopped" : "running",
      detail: live.runProblem ? `Signed by ${live.signedBy}, but VTX will not run it. Production rules says why.` : `Signed by ${live.signedBy}.${live.tests ? ` Safety tests: ${live.tests} passed.` : ""}`,
    }] : []),
    ...queue.filter((v) => v.status === "PENDING_CSO_REVIEW" && v.hazardLogId === id).map((v): Control => ({
      key: `${v.ruleId}@${v.semanticVersion}`, href: href(v.ruleId, v.semanticVersion), name: `${v.name ?? pathwayFor(v.ruleId)?.name ?? v.ruleId} v${v.semanticVersion}`, state: "waiting", detail: "Not signed yet.",
    })),
  ];
}

export function Hazards() {
  const hazards = useGet<Hazard[]>("/governance/hazards"), live = useGet<{ rules: ProductionRule[] }>("/runtime/production"), queue = useGet<QueueItem[]>("/governance/reviews");
  if (!hazards.data || !live.data || !queue.data) return <Loading error={hazards.error ?? live.error ?? queue.error} />;
  const patient = hazards.data.filter((h) => !h.software).map((h) => {
    const by = controlsOf(h.id, live.data!.rules, queue.data!);
    return { h, by, state: (["running", "stopped", "waiting"] as const).find((s) => by.some((c) => c.state === s)) ?? "none" as const };
  });
  const order = ["none", "stopped", "waiting", "running"];
  patient.sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
  const open = patient.filter((p) => p.state !== "running").length;
  return (
    <div className="space-y-5">
      <Title sub="What could harm a patient, and the signed pathways that deal with it. Gaps come first.">Hazards</Title>
      <Card>
        <h2 className="font-semibold">Dangers to patients</h2>
        <p className="mt-1 text-sm text-soft">{open ? `${open} of ${patient.length} have no pathway in use.` : `All ${patient.length} have a pathway in use. Each one protects only the patients on it.`}</p>
        <ul className="mt-3 divide-y divide-line">
          {patient.map(({ h, by, state }) => (
            <li key={h.id} className="py-4">
              <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1"><p className="min-w-0 flex-1 basis-64 font-semibold">{plainly(h)}</p><Chip tone={STATUS[state][0]}>{STATUS[state][1]}</Chip></div>
              {by.map((c) => <p key={c.key} className="mt-1 text-sm"><a className="text-plum-600 underline underline-offset-2" href={c.href}>{c.name}</a> <span className="text-soft">{c.detail}</span></p>)}
              <p className="mt-2 text-xs text-soft">{h.id} <Chip tone={band[h.initial.band]!}>Risk without controls {h.initial.band} ({h.initial.score})</Chip> <Chip tone={band[h.residual.band]!}>With controls {h.residual.band} ({h.residual.score})</Chip></p>
            </li>
          ))}
        </ul>
      </Card>
      <Card>
        <h2 className="font-semibold">Dangers in the software itself</h2>
        <p className="mt-1 text-sm text-soft">No pathway can control these. VTX does, and the controls are in the hazard log, VTX-HAZ-004.</p>
        <ul className="mt-3 divide-y divide-line">{hazards.data.filter((h) => h.software).map((h) => <li key={h.id} className="py-3 text-sm">{plainly(h)} <span className="text-xs text-soft">{h.id}</span></li>)}</ul>
      </Card>
    </div>
  );
}
