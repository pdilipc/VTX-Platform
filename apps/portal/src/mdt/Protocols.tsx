/** #/protocols/<id>: the draft protocols of the V3.1 prototype, and what VTX does about each standard today. Text to read: no rule uses it. */
import { useState } from "react";
import type { PatientPage } from "@vtx/mod-01-mdt";
import { CHECK_STATES, CSO, IN_VTX, PROTOCOL_IDS, PROTOCOLS, type InVtx, type Matrix, type ProtocolCheck, type ProtocolId } from "@vtx/mod-01-mdt/protocols-model";
import { Button, Card, Chip, Title, type Tone } from "../ui";
import { Tabs, Worktable } from "./Caseload";
import { link } from "./CareLoop";

const TONE: Record<InVtx, Tone> = { YES: "ok", PART: "warn", NO: "plain" };
const LEVEL = { RED: ["bad", "■ Red"], AMBER: ["warn", "▲ Amber"], GREEN: ["ok", "✓ Green"] } as const;
const Fact = ({ label, text }: { label: string; text: string }) => <div><dt className="text-xs text-soft">{label}</dt><dd className="mt-0.5 text-sm">{text}</dd></div>;

const Actions = ({ m }: { m: Matrix }) => (
  <Card>
    <h2 className="font-semibold">Action matrix: {m.title}</h2>
    <p className="mt-1 mb-3 text-sm text-soft">{m.note}</p>
    <Worktable heads={["Band", "When", "Action"]} rows={m.rows.map((r) => ({ key: r.label, cells: [<><Chip tone={LEVEL[r.level][0]}>{LEVEL[r.level][1]}</Chip><b className="mt-1 block font-semibold">{r.label}</b></>, r.when, r.act] }))} />
  </Card>
);

export function Protocols({ id }: { id: string }) {
  const k = PROTOCOL_IDS.find((x) => x === id) ?? "early", p = PROTOCOLS[k];
  const count = (n: InVtx) => p.rows.filter((r) => r.now === n).length;
  return (
    <div className="space-y-5">
      <Title>Protocols</Title>
      <Tabs label="Protocol" items={PROTOCOL_IDS.map((x) => ({ href: `#/protocols/${x}`, label: PROTOCOLS[x].title, current: x === k }))} />
      <p className="rounded-lg border border-line p-3 text-sm"><b>! Draft, not signed.</b> The clinical lead has not confirmed these numbers. VTX does not check readings against them and raises no alert from them.</p>
      <Card>
        <dl className="grid gap-x-6 gap-y-4 sm:grid-cols-2 lg:grid-cols-5">
          <Fact label="Clinical lead" text={p.lead} /><Fact label="Operational owner" text={p.owner} /><Fact label="Version" text={p.version} /><Fact label="Review" text={p.review} /><Fact label="Applies to" text={p.applies} />
        </dl>
      </Card>
      <Card>
        <h2 className="font-semibold">Standards ({p.rows.length})</h2>
        <p className="mt-1 mb-3 text-sm text-soft">VTX does {count("YES")} of these today, {count("PART")} in part, and {count("NO")} not yet.</p>
        <Worktable heads={["Area", "Standard", "In VTX today"]} rows={p.rows.map((r) => ({ key: r.area, cells: [
          <b className="font-semibold md:whitespace-nowrap">{r.area}</b>,
          <span className="block max-w-prose">{r.standard}{r.planned && <span className="block text-soft">Planned: {r.planned}</span>}</span>,
          <span className="block max-w-sm md:min-w-56"><Chip tone={TONE[r.now]}>{IN_VTX[r.now].icon} {IN_VTX[r.now].label}</Chip><span className="mt-1 block">{r.how}</span></span>,
        ] }))} />
      </Card>
      {p.matrices.map((m) => <Actions key={m.title} m={m} />)}
      <Card>
        <h2 className="font-semibold">Sign-off</h2>
        <dl className="mt-3 grid gap-4 sm:grid-cols-3">{([[p.lead, "Clinical lead"], [p.owner, "Operational owner"], [CSO, "Safety"]] as const).map(([who, as]) => (
          <div key={as}><dt className="text-xs text-soft">{as}</dt><dd className="mt-0.5 text-sm">{who}<span className="block text-soft">○ Awaiting signature</span></dd></div>
        ))}</dl>
      </Card>
    </div>
  );
}

/** Work finished in VTX settles a check. The record's own words stay beside it. */
function settled(c: ProtocolCheck, d: PatientPage): boolean {
  if (!c.settledBy) return false;
  if (c.settledBy === "SESSION") return d.loop?.rehab?.phase === "CLOSED";
  const chain = d.custody.find((x) => x.episodeRef === c.settledBy);
  return !!chain && !chain.now.length && chain.steps.some((s) => s.source === "VTX" && s.what === "Finished");
}

export function ProtocolChecks({ d, id }: { d: PatientPage; id: ProtocolId }) {
  const [open, setOpen] = useState(false);
  const checks = d.record?.checks?.[id], p = PROTOCOLS[id];
  if (!checks) return null;
  const rows = checks.map((c) => ({ c, done: settled(c, d) })), n = rows.filter((r) => !r.done && r.c.state !== "OK").length, who = d.card?.name ?? d.patientRef;
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3">
        <div className="mr-auto"><h2 className="font-semibold">Against the {p.title} protocol</h2><p className="text-sm text-soft">{n ? <span className="text-warn">! {n} of {rows.length} need action for {who}</span> : `✓ Nothing needs action for ${who}`}</p><p className="text-sm text-soft">Version {p.version}</p></div>
        <Button aria-expanded={open} aria-label={`${open ? "Hide" : "Show"} the ${p.title} protocol checks`} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</Button>
      </div>
      {open && <div className="mt-4 space-y-3">
        <Worktable heads={["Area", "Standard", "Now", "Status"]} rows={rows.map(({ c, done }) => ({ key: c.area, cells: [
          <b className="font-semibold md:whitespace-nowrap">{c.area}</b>, p.rows.find((r) => r.area === c.area)?.standard ?? "", c.now,
          done ? <Chip tone="ok">✓ Done in VTX</Chip> : <Chip tone={CHECK_STATES[c.state].tone}>{CHECK_STATES[c.state].icon} {CHECK_STATES[c.state].label}</Chip>,
        ] }))} />
        <p className="text-sm text-soft">From the patient's record. VTX marks a line as done when the work for it is finished here. The protocol is a draft: its owner, the Verada GP and the Clinical Safety Officer have not signed it. <a className={link} href={`#/protocols/${id}`}>Open the protocol</a></p>
      </div>}
    </Card>
  );
}
