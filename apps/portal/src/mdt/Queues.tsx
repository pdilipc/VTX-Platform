import { useEffect, useState } from "react";
import type { Queues as QueueData, QueuedTask } from "@vtx/mod-01-mdt";
import { PATHWAYS, TEAM_ROLES, type PathwayKey, type TeamRole } from "@vtx/mod-01-mdt/roles";
import { post, type Me } from "../api";
import { Button, Card, Chip, Loading, Note, Title, useGet } from "../ui";
import { Field, field, inHours, NoteForm, ukTime, UNAVAILABLE, useAction, type Listed } from "./shared";

type Act = ReturnType<typeof useAction>;
type Form = "complete" | "hand-back" | "cancel" | "assign" | null;

function TaskRow({ t, mine, coordinator, team, act }: { t: QueuedTask; mine: boolean; coordinator: boolean; team: Listed[]; act: Act }) {
  const [form, setForm] = useState<Form>(null);
  const [to, setTo] = useState("");
  const url = `/mdt/tasks/${t.taskId}`;
  const send = (path: string, body: object = {}) => act.run(() => post(`${url}/${path}`, body)).then((ok) => { if (ok) setForm(null); });
  const able = team.filter((m) => m.onDuty && m.userId && m.memberId !== t.ownerId && m.roles.includes(t.role) && m.pathways.includes(t.pathway) && ["CLEAR", "NOT_NEEDED"].includes(m.registrationState));
  const note = { busy: act.busy, onClose: () => setForm(null) };
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-60 flex-1">
          <p className="font-semibold">{t.title}</p>
          <p className="mt-0.5 text-sm text-soft">{t.patientRef} · {t.episodeRef} · {TEAM_ROLES[t.role].label} · {PATHWAYS[t.pathway]}</p>
          <p className="mt-0.5 text-sm">Due <b>{ukTime(t.dueAtUtc)}</b> · {t.ownerName ? <>{t.status === "ACCEPTED" ? "Accepted by" : "Offered to"} {mine ? "you" : t.ownerName}</> : "No owner"}</p>
          <p className="mt-0.5 text-xs text-soft">{t.routingReason}</p>
          {t.notes.map((n) => <p key={n.atUtc} className="mt-1 text-xs">{n.kind === "MOVED" ? "Moved" : "Handed back"} by {n.by}: {n.text}</p>)}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {t.priority === "URGENT" && <Chip tone="bad">▲ Urgent</Chip>}
          {t.attention.includes("OVERDUE") && <Chip tone="bad">! Overdue</Chip>}
          {t.attention.includes("NO_COVER") && <Chip tone="warn">? No cover</Chip>}
          {t.ownerUnavailable && <Chip tone="warn">! Owner {UNAVAILABLE[t.ownerUnavailable]}</Chip>}
        </div>
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        {mine && t.status === "OFFERED" && <Button kind="primary" disabled={act.busy} onClick={() => void send("accept")}>Accept</Button>}
        {mine && t.status === "ACCEPTED" && <Button kind="primary" onClick={() => setForm("complete")}>Complete</Button>}
        {mine && <Button onClick={() => setForm("hand-back")}>Hand back</Button>}
        {t.canTake && <Button kind="primary" disabled={act.busy} onClick={() => void send("accept")}>Take this task</Button>}
        {coordinator && <Button onClick={() => setForm("assign")}>Give to someone</Button>}
        {coordinator && <Button onClick={() => setForm("cancel")}>Cancel task</Button>}
      </div>
      {form === "complete" && <NoteForm {...note} label="What was done?" action="Mark as done" onSubmit={(n) => void send("complete", { note: n })} />}
      {form === "hand-back" && <NoteForm {...note} label="Why are you handing this back?" action="Hand back" onSubmit={(n) => void send("hand-back", { note: n })} />}
      {form === "cancel" && <NoteForm {...note} label="Why is this being cancelled?" action="Cancel task" onSubmit={(n) => void send("cancel", { note: n })} />}
      {form === "assign" && (able.length
        ? <NoteForm {...note} label="Reason" action="Give task" onSubmit={(n) => void send("assign", { memberId: to, note: n })}>
            <Field label="Person"><select required className={field} value={to} onChange={(e) => setTo(e.target.value)}><option value="">Choose…</option>{able.map((m) => <option key={m.memberId} value={m.memberId}>{m.name}</option>)}</select></Field>
          </NoteForm>
        : <div className="mt-3"><Note tone="warn">Nobody else with this role is on duty with a clear register check. Change that in the <a className="underline" href="#/team">team directory</a>.</Note></div>)}
    </li>
  );
}

const List = ({ heading, sub, items, empty, ...row }: { heading: string; sub: string; items: QueuedTask[]; empty: string; me: string | undefined; coordinator: boolean; team: Listed[]; act: Act }) => (
  <Card>
    <h2 className="font-semibold">{heading} ({items.length})</h2><p className="mt-1 text-sm text-soft">{sub}</p>
    {items.length ? <ul className="mt-2 divide-y divide-line">{items.map((t) => <TaskRow key={t.taskId} t={t} mine={!!row.me && t.ownerId === row.me} coordinator={row.coordinator} team={row.team} act={row.act} />)}</ul>
      : <p className="mt-3 text-sm">{empty}</p>}
  </Card>
);

function NewTask({ act, onClose }: { act: Act; onClose: () => void }) {
  const [f, set] = useState({ patientRef: "", episodeRef: "", title: "", role: "" as TeamRole | "", pathway: "" as PathwayKey | "", priority: "" as "URGENT" | "ROUTINE" | "", dueAt: "" });
  const on = (k: keyof typeof f) => (e: { target: { value: string } }) => set({ ...f, [k]: e.target.value });
  const submit = () => act.run(() => post("/mdt/tasks", { ...f, dueAt: new Date(f.dueAt).toISOString() })).then((ok) => { if (ok) onClose(); });
  return (
    <Card><h2 className="font-semibold">New task</h2>
      <form className="mt-3 grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
        <Field label="Patient reference (made-up patients only)"><input required className={field} maxLength={60} value={f.patientRef} onChange={on("patientRef")} /></Field>
        <Field label="Episode reference"><input required className={field} maxLength={60} value={f.episodeRef} onChange={on("episodeRef")} /></Field>
        <div className="md:col-span-2"><Field label="What is needed?"><input required className={field} maxLength={300} value={f.title} onChange={on("title")} /></Field></div>
        <Field label="Role that should do it"><select required className={field} value={f.role} onChange={on("role")}><option value="">Choose…</option>{Object.entries(TEAM_ROLES).map(([id, r]) => <option key={id} value={id}>{r.label}</option>)}</select></Field>
        <Field label="Pathway"><select required className={field} value={f.pathway} onChange={on("pathway")}><option value="">Choose…</option>{Object.entries(PATHWAYS).map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select></Field>
        <Field label="Priority"><select required className={field} value={f.priority} onChange={on("priority")}><option value="">Choose…</option><option value="URGENT">Urgent</option><option value="ROUTINE">Routine</option></select></Field>
        <Field label="Due (this computer's time)"><input required type="datetime-local" className={field} value={f.dueAt} onChange={on("dueAt")} /></Field>
        <div className="flex gap-2 md:col-span-2"><Button kind="primary" type="submit" disabled={act.busy}>Add and route</Button><Button onClick={onClose}>Close</Button></div>
      </form>
    </Card>
  );
}

export function Queues({ me }: { me: Me }) {
  const { data, error, reload } = useGet<QueueData>("/mdt/queues");
  const team = useGet<Listed[]>("/mdt/team");
  const act = useAction(() => Promise.all([reload(), team.reload()]));
  const [adding, setAdding] = useState(false);
  // New work and expired duty show up without a refresh.
  useEffect(() => { const id = setInterval(() => void reload(), 30_000); return () => clearInterval(id); }, [reload]);
  if (!data) return <Loading error={error} />;
  const onDuty = data.me?.onDutyUntilUtc && new Date(data.me.onDutyUntilUtc) > new Date() ? data.me.onDutyUntilUtc : null;
  const duty = (until: string | null) => void act.run(() => post(`/mdt/team/${data.me!.memberId}/duty`, { until }));
  const row = { me: data.me?.memberId, coordinator: me.permissions.includes("task:coordinate"), team: team.data ?? [], act };
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Title sub="Work goes to someone on duty with the right role, pathway and a clear register check. They still have to accept it.">My queue</Title>
        <Button onClick={() => setAdding(true)}>New task</Button>
      </div>
      {error && <Note tone="bad">This list may be out of date. {error}</Note>}
      {act.problem}
      {data.me ? (
        <Card className="flex flex-wrap items-center gap-3">
          <p className="mr-auto text-sm">{onDuty ? <>You are <b>on duty</b> until {ukTime(onDuty)}.</> : <>You are <b>off duty</b>. New work will not be offered to you.</>}</p>
          {onDuty ? <Button disabled={act.busy} onClick={() => duty(null)}>Go off duty</Button>
            : [8, 12].map((h) => <Button key={h} kind="primary" disabled={act.busy} onClick={() => duty(inHours(h))}>On duty for {h} hours</Button>)}
        </Card>
      ) : <Note tone="warn">You are not in the team directory, so no work can be offered to you. Ask the MDT coordinator to add you.</Note>}
      {adding && <NewTask act={act} onClose={() => setAdding(false)} />}
      {data.needsAttention && <List {...row} heading="Needs someone to step in" sub="No cover, overdue, or the owner cannot do it now." items={data.needsAttention} empty="Everything has an owner and is on time." />}
      <List {...row} heading="Yours" sub="Offered to you or accepted by you." items={data.mine} empty="Nothing is waiting for you." />
      <List {...row} heading="Your role's queue" sub="Open work for your roles and pathways that others have, or that has no owner." items={data.roleQueue} empty="Nothing else is open for your roles." />
    </div>
  );
}
