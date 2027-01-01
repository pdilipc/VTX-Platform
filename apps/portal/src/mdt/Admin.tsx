/** Administration: who has access, devices, and connections. Follows the admin console in the V3.1 prototype. No clinical details. */
import { useState } from "react";
import type { Access, Connections as Data, ConnectionView } from "@vtx/mod-01-mdt";
import { KIND_IDS, KINDS, SETTING_IDS, SETTINGS, STATUS, typeOf, type Checked, type ConnectionEvent, type Settings } from "@vtx/mod-01-mdt/connections-model";
import { post } from "../api";
import { Button, Card, Chip, Loading, Note, Title, useGet } from "../ui";
import { Area, Form, link, Num, Small } from "./CareLoop";
import { Field, field, OpenRow, Rows, ukTime, useAction } from "./shared";

type Act = ReturnType<typeof useAction>;
const ORGS: Record<string, string> = { "verada-health-ltd": "Verada Health Ltd", "verada-clinics-ltd": "Verada Clinics Ltd" };

export function People({ screensOf }: { screensOf: (a: Access) => string[] }) {
  const { data, error } = useGet<Access[]>("/admin/access");
  const [find, setFind] = useState("");
  if (!data) return <Loading error={error} />;
  const has = (a: Access) => `${a.name} ${a.jobTitle} ${a.registration}`.toLowerCase().includes(find.trim().toLowerCase());
  const shown = data.filter(has), orgs = [...new Set(shown.map((a) => a.organisations[0]!))];
  return (
    <div className="space-y-4">
      <Title sub="Who can sign in, and which screens they can open.">People and access</Title>
      <Note tone="plain">These are test accounts. Adding a person, changing a role and removing access come with the real staff sign-in (Keycloak).</Note>
      <div className="max-w-sm"><Field label="Find a person or role"><input type="search" className={field} value={find} onChange={(e) => setFind(e.target.value)} /></Field></div>
      {!shown.length && <p className="text-sm">Nobody matches "{find.trim()}".</p>}
      {orgs.map((o) => { const people = shown.filter((a) => a.organisations[0] === o); return (
        <Rows key={o} heading={ORGS[o] ?? o} count={people.length} empty="">
          {people.map((a) => { const screens = screensOf(a); return (
            <OpenRow key={a.registration + a.name} title={a.name} sub={a.jobTitle} meta={a.lastSignInUtc ? `Last sign-in ${ukTime(a.lastSignInUtc)}` : <span className="text-soft">Not signed in yet</span>}>
              <p><b className="font-semibold">Registration.</b> {a.registration}</p>
              <p><b className="font-semibold">Screens.</b> {screens.length ? screens.join(", ") : "None in this portal"}</p>
            </OpenRow>); })}
        </Rows>); })}
    </div>
  );
}

function Count({ c, act, onClose }: { c: ConnectionView; act: Act; onClose: () => void }) {
  const [f, set] = useState({ assigned: String(c.stock?.assigned ?? ""), inStock: String(c.stock?.inStock ?? ""), offline: String(c.stock?.offline ?? "") });
  const ok = Object.values(f).every((s) => /^\d{1,6}$/.test(s.trim()));
  return (
    <Form onSubmit={() => void act.run(() => post(`/admin/connections/${c.id}/STOCK`, { seen: c.seen, stock: { assigned: Number(f.assigned), inStock: Number(f.inStock), offline: Number(f.offline) } })).then((done) => { if (done) onClose(); })}>
      <div className="grid gap-3 sm:grid-cols-3">
        <Num label="With patients" value={f.assigned} onChange={(assigned) => set({ ...f, assigned })} /><Num label="In stock" value={f.inStock} onChange={(inStock) => set({ ...f, inStock })} /><Num label="Offline, of those with patients" value={f.offline} onChange={(offline) => set({ ...f, offline })} />
      </div>
      <div className="flex items-center gap-3"><Button kind="primary" type="submit" disabled={act.busy || !ok}>Save count</Button><Button onClick={onClose}>Close</Button>{!ok && <span className="text-sm text-soft">Enter whole numbers</span>}</div>
    </Form>
  );
}

export function Devices() {
  const { data, error, reload } = useGet<Data>("/admin/connections");
  const act = useAction(reload);
  const [open, setOpen] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  return (
    <div className="space-y-4">
      <Title sub="How many are with patients, in stock and offline.">Devices</Title>
      <Note tone="plain">The numbers are samples from your prototype and are counted by hand. Once a device is connected, VTX can count the offline ones by itself.</Note>
      {act.problem}
      <Card><ul className="divide-y divide-line">{data.connections.filter((c) => typeOf(c.id).stocked).map((c) => { const t = typeOf(c.id), s = c.stock; return (
        <li key={c.id} className="py-3">
          <div className="grid items-center gap-x-6 gap-y-2 md:grid-cols-[minmax(0,1fr)_7rem_9rem_9rem_auto]">
            <div><p className="font-semibold">{t.name}</p><p className="text-sm text-soft">{t.what}</p><p className="text-sm text-soft">{c.countedBy ? `Counted ${ukTime(c.countedBy.atUtc)}, ${c.countedBy.name}` : "Not counted yet"}</p></div>
            <p className="text-sm"><Small>With patients</Small>{s?.assigned ?? "Not known"}</p>
            <p className="text-sm"><Small>In stock</Small>{s ? s.inStock || <span className="font-semibold text-warn">! None left</span> : "Not known"}</p>
            <p className="text-sm"><Small>Offline</Small>{s ? s.offline ? <span className="font-semibold text-warn">! {s.offline} offline</span> : "0" : "Not known"}</p>
            <Button aria-expanded={open === c.id} aria-label={`Update ${t.name}`} onClick={() => setOpen(open === c.id ? null : c.id)}>Update</Button>
          </div>
          {open === c.id && <Count key={c.seen} c={c} act={act} onClose={() => setOpen(null)} />}
        </li>); })}</ul></Card>
      <p className="text-sm"><a className={link} href="#/connections">See how each device will connect</a></p>
    </div>
  );
}

const DONE: Record<ConnectionEvent["kind"], string> = { SETTINGS: "Details saved", TRIED: "Samples tried", SENT: "Sent to the safety officer", APPROVED: "Approved", DECLINED: "Not approved", STOCK: "Devices counted" };

const Result = ({ title, c }: { title: string; c: Checked }) => (
  <div><Small>{title}</Small><ul className="mt-1 space-y-1">
    {c.taken.map((t) => <li key={t}><span className="text-ok">✓ Accepted.</span> {t}</li>)}
    {c.held.map((h) => <li key={h.what}><span className="text-warn">! Held.</span> {h.what}: {h.why}</li>)}
  </ul></div>
);

function Details({ c, act, onClose }: { c: ConnectionView; act: Act; onClose: () => void }) {
  const [f, set] = useState<Settings>(c.settings ?? { supplier: "", contact: "", product: "", purpose: "", certificate: "", dataProtection: "" });
  const left = SETTING_IDS.filter((k) => !f[k].trim());
  return (
    <Form onSubmit={() => void act.run(() => post(`/admin/connections/${c.id}/SETTINGS`, { seen: c.seen, settings: f })).then((ok) => { if (ok) onClose(); })}>
      {c.tried && <p className="text-warn">! Saving new details starts again: the samples and the approval have to be repeated.</p>}
      <div className="grid gap-3 md:grid-cols-2">{SETTING_IDS.map((k) => <Field key={k} label={SETTINGS[k]}><input className={field} maxLength={500} value={f[k]} onChange={(e) => set({ ...f, [k]: e.target.value })} /></Field>)}</div>
      <p className="text-soft">Do not type passwords or access keys here. They are kept on the server and never shown.</p>
      <div className="flex flex-wrap items-center gap-3"><Button kind="primary" type="submit" disabled={act.busy || left.length > 0}>Save details</Button><Button onClick={onClose}>Close</Button>{left.length > 0 && <span className="text-soft">{left.length} still to fill in</span>}</div>
    </Form>
  );
}

function Answer({ c, act }: { c: ConnectionView; act: Act }) {
  const [note, setNote] = useState("");
  const send = (kind: "APPROVED" | "DECLINED") => void act.run(() => post(`/admin/connections/${c.id}/${kind}`, { seen: c.seen, note }));
  return (
    <Form onSubmit={() => send("APPROVED")}>
      <Area label="What you checked, or what has to change" rows={2} value={note} onChange={setNote} />
      <div className="flex flex-wrap gap-2"><Button kind="primary" type="submit" disabled={act.busy || !note.trim()}>Approve</Button><Button disabled={act.busy || !note.trim()} onClick={() => send("DECLINED")}>Do not approve</Button></div>
    </Form>
  );
}

function One({ c, d, act }: { c: ConnectionView; d: Data; act: Act }) {
  const t = typeOf(c.id), s = STATUS[c.status], [editing, setEditing] = useState(false);
  const send = (kind: "TRIED" | "SENT") => void act.run(() => post(`/admin/connections/${c.id}/${kind}`, { seen: c.seen }));
  const next = { NOT_SET_UP: "Next: fill in the details", SET_UP: c.tried ? "Next: the samples failed, check again" : "Next: try the samples", TRIED: "Next: send for approval", WITH_CSO: d.canApprove ? "Next: your approval" : "Waiting for approval", APPROVED: "Waiting for the live version", DECLINED: "Next: change the details" }[c.status];
  const withAdmin = !d.canManage && ["NOT_SET_UP", "SET_UP", "TRIED", "DECLINED"].includes(c.status);
  return (
    <OpenRow title={t.name} sub={t.what} status={<Chip tone={s.tone}>{s.label}</Chip>} meta={withAdmin ? "With the administrator" : next}>
      <p><b className="font-semibold">How it connects.</b> {t.route}</p>
      <p><b className="font-semibold">Accepts.</b> {Object.values(t.fields).map((f) => "text" in f ? f.label : `${f.label}${f.unit && ` (${f.unit})`}`).join(", ")}</p>
      {c.settings && !editing && <dl className="grid gap-x-8 gap-y-2 md:grid-cols-2">{SETTING_IDS.map((k) => <div key={k}><dt className="text-xs font-medium text-soft">{SETTINGS[k]}</dt><dd>{c.settings![k]}</dd></div>)}</dl>}
      {c.tried && <section className="border-t border-line pt-3"><h3 className="font-semibold">Samples {c.tried.passed ? "passed" : "did not pass"}</h3><p className="text-soft">Made-up messages, not the maker's format. The second one holds a mistake on purpose, so VTX must hold that part back.</p>
        <div className="mt-2 grid gap-4 md:grid-cols-2"><Result title="Good sample" c={c.tried.good} /><Result title="Faulty sample" c={c.tried.faulty} /></div></section>}
      {c.answer && <p><b className="font-semibold">{c.status === "APPROVED" ? "Approved" : "Not approved"}</b> by {c.answer.by}, {ukTime(c.answer.atUtc)}. {c.answer.note}</p>}
      {c.status === "APPROVED" && <p className="text-soft">Nothing is sent or received. Live links are switched off in this test version.</p>}
      {d.canManage && (editing ? <Details c={c} act={act} onClose={() => setEditing(false)} /> : <div className="flex flex-wrap gap-2">
        {c.status === "SET_UP" && <Button kind="primary" disabled={act.busy} onClick={() => send("TRIED")}>Try the samples</Button>}
        {c.status === "TRIED" && <Button kind="primary" disabled={act.busy} onClick={() => send("SENT")}>Send to the safety officer</Button>}
        <Button kind={c.status === "NOT_SET_UP" || c.status === "DECLINED" ? "primary" : "quiet"} onClick={() => setEditing(true)}>{c.settings ? "Change details" : "Fill in the details"}</Button>
      </div>)}
      {d.canApprove && c.status === "WITH_CSO" && <Answer c={c} act={act} />}
      {c.history.some((h) => h.kind !== "STOCK") && <div><Small>History</Small><ul>{c.history.filter((h) => h.kind !== "STOCK").map((h, i) => <li key={i} className="text-soft">{DONE[h.kind]}, {h.by}, {ukTime(h.atUtc)}</li>)}</ul></div>}
    </OpenRow>
  );
}

export function Connections() {
  const { data, error, reload } = useGet<Data>("/admin/connections");
  const act = useAction(reload);
  if (!data) return <Loading error={error} />;
  return (
    <div className="space-y-4">
      <Title sub="Devices, AI scribes, decision support and NHS systems that may send data to VTX.">Connections</Title>
      <Note tone="plain">Nothing is connected yet. Each one is set up, tried with made-up messages, and approved by the Clinical Safety Officer before it can go live.</Note>
      {act.problem}
      {KIND_IDS.map((k) => { const rows = data.connections.filter((c) => typeOf(c.id).kind === k); return (
        <Rows key={k} heading={KINDS[k].label} count={rows.length} sub={KINDS[k].rule} empty="">{rows.map((c) => <One key={c.id} c={c} d={data} act={act} />)}</Rows>); })}
    </div>
  );
}
