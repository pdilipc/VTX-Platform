/** The record of each episode, on the Activity tab: who was responsible for the patient at each step, from the first reading to the outcome. */
import { useState } from "react";
import type { CustodyChain, CustodyStep, PatientPage as Page } from "@vtx/mod-01-mdt";
import { TEAM_ROLES } from "@vtx/mod-01-mdt/roles";
import { post } from "../api";
import { Button, Card } from "../ui";
import { NewTask } from "./Queues";
import { NoteForm, ukTime, type useAction } from "./shared";

const Step = ({ s }: { s: CustodyStep }) => (
  <li className="grid gap-x-4 gap-y-0.5 py-3 text-sm md:grid-cols-[9rem_minmax(0,1fr)_13rem]">
    <span className="text-soft">{ukTime(s.atUtc)}</span>
    <span><b className="font-semibold">{s.by}</b><span className="block">{s.what}{s.about && <>: {s.about}</>}</span>{s.note && <span className="block text-soft">{s.note}</span>}</span>
    <span><span className="text-soft">Responsible: </span>{s.holder ?? "nobody yet"}</span>
  </li>
);

function Chain({ c, d, act, startOpen }: { c: CustodyChain; d: Page; act: ReturnType<typeof useAction>; startOpen: boolean }) {
  const [open, setOpen] = useState(startOpen);
  const [form, setForm] = useState<"pass" | "end" | null>(null);
  const recorded = d.record?.episodes.some((e) => e.episodeRef === c.episodeRef && !e.outcome);
  const pathway = c.pathway ?? d.card?.pathways[0]?.pathway;
  return (
    <Card>
      <div className="flex flex-wrap items-start gap-3">
        <div className="mr-auto min-w-0">
          <h2 className="font-semibold">{c.title}</h2>
          <div className="mt-1 text-sm">{c.outcome ? <p>✓ Ended{c.outcome.by && <> by {c.outcome.by}</>}{c.outcome.atUtc && <>, {ukTime(c.outcome.atUtc)}</>}. {c.outcome.text}</p>
            : c.now.length ? c.now.map((n) => <p key={n.taskId}><b className="font-semibold">Now: {n.holder ?? "! nobody"}</b>{n.holder && !n.accepted && " (offered, not accepted yet)"}. {n.title}, due {ukTime(n.dueAtUtc)}.</p>)
            : <p className="font-semibold text-warn">! Nobody is responsible now. Pass it on, or end the episode.</p>}</div>
        </div>
        <Button aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide steps" : `Show ${c.steps.length} ${c.steps.length === 1 ? "step" : "steps"}`}</Button>
      </div>
      {open && <ol className="mt-3 divide-y divide-line border-t border-line">{c.steps.map((s, i) => <Step key={i} s={s} />)}</ol>}
      {open && !c.outcome && recorded && <div className="mt-3 space-y-3 border-t border-line pt-3">
        {c.next && <p className="text-sm"><span className="text-soft">Next step in the prototype: </span>{c.next.title} ({TEAM_ROLES[c.next.role].label.toLowerCase()})</p>}
        {!form && <div className="flex flex-wrap gap-2">
          <Button {...(c.now.length ? {} : { kind: "primary" as const })} onClick={() => setForm("pass")}>Pass to the next person</Button>
          {!c.now.length && <Button onClick={() => setForm("end")}>End this episode</Button>}
        </div>}
        {form === "pass" && <NewTask act={act} onClose={() => setForm(null)} start={{ patientRef: d.patientRef, episodeRef: c.episodeRef, title: c.next?.title ?? "", role: c.next?.role ?? "", ...(pathway ? { pathway } : {}) }} />}
        {form === "end" && <NoteForm label="What was the outcome?" action="End the episode" busy={act.busy} onClose={() => setForm(null)}
          onSubmit={(note) => void act.run(() => post(`/mdt/patients/${encodeURIComponent(d.patientRef)}/end-episode`, { episodeRef: c.episodeRef, note })).then((ok) => { if (ok) setForm(null); })} />}
      </div>}
    </Card>
  );
}

export function Custody({ d, act }: { d: Page; act: ReturnType<typeof useAction> }) {
  return (
    <>
      <p className="max-w-prose text-sm text-soft">Every step from the first reading to the outcome, and who was responsible after it. Steps taken in VTX come from the audit log and cannot be changed.</p>
      {d.custody.map((c, i) => <Chain key={c.episodeRef} c={c} d={d} act={act} startOpen={i === 0} />)}
    </>
  );
}
