/** Alerts hub: every patient with something open, who has the next step, and the shift handover. Layout follows the V3.1 prototype. */
import { useEffect, type ReactNode } from "react";
import type { Hub, HubRow } from "@vtx/mod-01-mdt";
import { HUB_FILTERS, handoverOf, type HubFilter } from "@vtx/mod-01-mdt/hub-model";
import { ageOn, LEVELS } from "@vtx/mod-01-mdt/patient-card";
import { ukDate } from "@vtx/mod-01-mdt/readiness";
import { PATHWAYS } from "@vtx/mod-01-mdt/roles";
import { post } from "../api";
import { Button, Card, Chip, Loading, Note, Title, useGet } from "../ui";
import { clock, link } from "./CareLoop";
import { patientLink, ukTime, useAction } from "./shared";

const sameDay = (iso: string, now: Date) => ukDate(new Date(iso)) === ukDate(now);
const when = (iso: string, now: Date) => (sameDay(iso, now) ? clock(iso) : ukTime(iso));
const nameOf = (r: HubRow) => r.card?.name ?? r.patientRef;
const COLS = "lg:grid-cols-[6rem_minmax(8rem,1fr)_minmax(0,1.9fr)_minmax(0,1.4fr)_7.5rem]";

function AlertRow({ r, now, act }: { r: HubRow; now: Date; act: ReturnType<typeof useAction> }) {
  const l = LEVELS[r.level], t = r.task, late = !!t && new Date(t.dueAtUtc) <= now;
  const action = t && (t.canTake ? "Take" : r.mine && t.status === "OFFERED" ? "Accept" : null);
  return (
    <li className={`grid gap-x-4 gap-y-1 py-3 text-sm ${COLS}`}>
      <span><Chip tone={l.tone}>{l.icon} {l.label}</Chip></span>
      <span className="min-w-0"><a href={patientLink(r.patientRef)} className={`text-base font-semibold ${link}`}>{nameOf(r)}</a>
        {r.card && <span className="block text-soft">{ageOn(r.card.bornOn, ukDate(now))} · {r.card.pathways.map((p) => PATHWAYS[p.pathway]).join(", ")}</span>}</span>
      <span className="min-w-0">{r.why || "No open alert"}{r.last && <span className="block text-soft">{r.last.inVtx ? `Last step ${when(r.last.atUtc, now)}: ${r.last.what.replace(/[.]$/, "")}. ${r.last.by}` : `Reported ${when(r.last.atUtc, now)} by ${r.last.by}`}</span>}</span>
      <span className="min-w-0">{t ? <>{t.title}<b className={`block font-semibold ${late ? "text-bad" : ""}`}>{late ? "! Overdue, was due " : "Due "}{when(t.dueAtUtc, now)}</b></>
        : r.next ? r.next.title : r.level === "NONE" ? <span className="text-soft">Nothing due</span> : <b className="font-semibold text-warn">! No next step</b>}</span>
      <span className="flex flex-wrap items-center gap-2 lg:block">{t && (!t.ownerName || t.ownerUnavailable ? <b className="font-semibold text-warn">! {t.ownerName ? `${t.ownerName}, not available` : "No owner"}</b> : <>{r.mine ? "You" : t.ownerName}{t.status === "OFFERED" && <span className="block text-soft">Not accepted yet</span>}</>)}
        {action && <Button className="lg:mt-2" disabled={act.busy} aria-label={`${action} ${t!.title}, ${nameOf(r)}`} onClick={() => void act.run(() => post(`/mdt/tasks/${t!.taskId}/accept`))}>{action}</Button>}</span>
    </li>
  );
}

const Group = ({ head, rows, children }: { head: string; rows: HubRow[]; children: (r: HubRow) => ReactNode }) => (
  <div className="border-t border-line py-3 first:border-0">
    <h3 className="text-sm font-semibold">{head} ({rows.length})</h3>
    {rows.length ? <ul className="mt-1 space-y-1.5 text-sm">{rows.map((r) => <li key={r.patientRef}><a className={link} href={patientLink(r.patientRef)}>{nameOf(r)}</a> {children(r)}</li>)}</ul> : <p className="mt-1 text-sm text-soft">None</p>}
  </div>
);

export function Alerts({ filter }: { filter: string }) {
  const { data, error, reload } = useGet<Hub>("/mdt/hub");
  const act = useAction(reload);
  useEffect(() => { const id = setInterval(() => void reload(), 30_000); return () => clearInterval(id); }, [reload]);
  if (!data) return <Loading error={error} />;
  const now = new Date(), chosen = (filter in HUB_FILTERS ? filter : "action") as HubFilter;
  const mine = data.rows.filter((r) => r.inScope), rows = mine.filter(HUB_FILTERS[chosen].has);
  const others = data.rows.filter((r) => !r.inScope && r.level !== "NONE").length;
  const h = handoverOf(mine, new Date(data.shift.fromUtc));
  return (
    <div className="space-y-5">
      <Title sub="Patients on your pathways, worst first.">Alerts</Title>
      {error && <Note tone="bad">This page may be out of date. {error}</Note>}
      {act.problem}
      <nav aria-label="Filter" className="flex flex-wrap gap-x-5 border-b border-line">
        {(Object.keys(HUB_FILTERS) as HubFilter[]).map((k) => <a key={k} href={`#/alerts/${k}`} aria-current={k === chosen ? "page" : undefined}
          className={`-mb-px flex min-h-11 items-center gap-1.5 border-b-2 text-sm ${k === chosen ? "border-plum-600 font-semibold text-plum-600" : "border-transparent text-soft hover:text-ink"}`}>{HUB_FILTERS[k].label} <span>{mine.filter(HUB_FILTERS[k].has).length}</span></a>)}
      </nav>
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_17rem]">
        <Card>
          <div aria-hidden="true" className={`hidden gap-x-4 pb-2 text-sm text-soft lg:grid ${COLS}`}><span>Level</span><span>Patient</span><span>Why, and the last step</span><span>Next step</span><span>Who has it</span></div>
          {rows.length ? <ul className="divide-y divide-line lg:border-t lg:border-line">{rows.map((r) => <AlertRow key={r.patientRef} r={r} now={now} act={act} />)}</ul> : <p className="text-sm">Nobody here now.</p>}
          {others > 0 && <p className="mt-3 border-t border-line pt-3 text-sm text-soft">{others} more {others === 1 ? "patient needs" : "patients need"} action on pathways you do not cover. <a className={link} href="#/patients">See all patients</a></p>}
        </Card>
        <Card>
          <h2 className="font-semibold">Shift handover at {clock(data.shift.untilUtc)}</h2>
          <p className="mt-1 text-sm text-soft">This shift began at {clock(data.shift.fromUtc)}.</p>
          <div className="mt-2">
            <Group head="Waiting for someone to accept" rows={h.waiting}>{(r) => <>{LEVELS[r.level].label}, {r.task?.ownerName ? `offered to ${r.mine ? "you" : r.task.ownerName}` : "no owner"}</>}</Group>
            <Group head="Acted on this shift" rows={h.acted}>{(r) => <>{clock(r.last!.atUtc)}, {r.last!.what.replace(/[.]$/, "")}. {r.last!.by}</>}</Group>
            <Group head="Overdue" rows={h.overdue}>{(r) => <>{r.task?.title}</>}</Group>
          </div>
          <p className="border-t border-line pt-3 text-sm"><a className={link} href="#/today">Hand over your own work on Today</a></p>
        </Card>
      </div>
    </div>
  );
}
