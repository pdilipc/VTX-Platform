import { useState } from "react";
import type { Alert, StoredPlan } from "@vtx/mod-01-mdt";
import { contactsProblem, FALLBACK, laterThanStandard, STANDARD, thresholdProblem, TIER_IDS, TIERS, type AlertingTier, type Contact, type ContactRole, type Contacts, type Guardrails } from "@vtx/mod-01-mdt/limits";
import { TEAM_ROLES } from "@vtx/mod-01-mdt/roles";
import { post, type Me } from "../api";
import { Button, Card, Chip, Loading, Note, Title, useGet } from "../ui";
import { Field, field, inHours, OpenRow, Rows, ukDay, ukTime, useAction, type Listed } from "./shared";

type Act = ReturnType<typeof useAction>;
export interface PlanData { limits: Guardrails; ruleVersion: string; plans: StoredPlan[]; names: Record<string, string> }
const CONTACT_ROLES: ContactRole[] = ["VIRTUAL_HUB_NURSE", "VIRTUAL_WARD_MD", "MDT_COORDINATOR"];
const ICON: Record<AlertingTier, string> = { RED_ALERT: "▲", AMBER_ALERT: "◆", QUALITY_HOLD: "?" };

function ContactList({ tier, value, team, onChange }: { tier: AlertingTier; value: Contact[]; team: Listed[]; onChange: (v: Contact[]) => void }) {
  const set = (i: number, c: Contact) => onChange(value.map((x, j) => (j === i ? c : x)));
  const total = value.reduce((n, c) => n + (c.responseSlaMinutes || 0), 0);
  return (
    <fieldset className="rounded-lg border border-line bg-white p-3">
      <legend className="px-1 text-sm font-semibold">{ICON[tier]} {TIERS[tier].label}</legend>
      <ol className="space-y-3">
        {value.map((c, i) => (
          <li key={i} className="grid items-end gap-3 md:grid-cols-[1fr_1fr_8rem_auto]">
            <Field label={`${i === 0 ? "First" : "Then"} ask`}><select className={field} value={c.role} onChange={(e) => set(i, { role: e.target.value as ContactRole, responseSlaMinutes: c.responseSlaMinutes })}>{CONTACT_ROLES.map((r) => <option key={r} value={r}>{TEAM_ROLES[r].label}</option>)}</select></Field>
            <Field label="Named person"><select className={field} value={c.userId ?? ""} onChange={(e) => set(i, { role: c.role, responseSlaMinutes: c.responseSlaMinutes, ...(e.target.value ? { userId: e.target.value } : {}) })}>
              <option value="">Whoever is on duty</option>{team.filter((m) => m.active && m.userId && m.roles.includes(c.role) && m.pathways.includes("virtual-ward")).map((m) => <option key={m.memberId} value={m.userId!}>{m.name}</option>)}</select></Field>
            <Field label="Minutes to accept"><input type="number" required min={5} max={TIERS[tier].limitMinutes} className={field} value={c.responseSlaMinutes || ""} onChange={(e) => set(i, { ...c, responseSlaMinutes: Number(e.target.value) })} /></Field>
            <Button disabled={value.length === 1} onClick={() => onChange(value.filter((_, j) => j !== i))}>Remove</Button>
          </li>
        ))}
      </ol>
      <div className="mt-3 flex flex-wrap items-center gap-3"><Button disabled={value.length >= 6} onClick={() => onChange([...value, { role: "VIRTUAL_WARD_MD", responseSlaMinutes: 15 }])}>Add contact</Button>
        <span className="text-sm">{total} of {TIERS[tier].limitMinutes} minutes used</span></div>
    </fieldset>
  );
}

export function PlanForm({ from, limits, team, act, onClose }: { from: StoredPlan | null; limits: Guardrails; team: Listed[]; act: Act; onClose: () => void }) {
  const p = from?.plan;
  const [ids, setIds] = useState({ patientRef: p?.patientId ?? "SYN-", episodeRef: p?.episodeId ?? "" });
  const [custom, setCustom] = useState(p?.hasCustomThresholds ?? false);
  const [t, setT] = useState({ spo2Red: p?.customThresholds?.spo2Red ?? STANDARD.spo2Red, rrAmber: p?.customThresholds?.rrAmber ?? STANDARD.rrAmber });
  const [contacts, setContacts] = useState<Contacts>(p?.contacts ?? FALLBACK);
  const [rationale, setRationale] = useState("");
  const [due, setDue] = useState("");
  const problem = (custom ? thresholdProblem(t, limits) : null) ?? contactsProblem(contacts);
  const save = () => act.run(() => post("/mdt/plans", { ...ids, customThresholds: custom ? t : null, contacts, rationale, reviewDue: `${due}T12:00:00Z`, basedOnVersion: p?.version ?? 0 })).then((ok) => { if (ok) onClose(); });
  return (
    <Card><h2 className="font-semibold">{p ? `New version of ${p.patientId}'s plan` : "New escalation plan"}</h2>
      <form className="mt-3 space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
        <div className="grid gap-4 md:grid-cols-2">
          <Field label="Patient reference (made-up patients only)"><input required readOnly={!!p} maxLength={60} className={field} value={ids.patientRef} onChange={(e) => setIds({ ...ids, patientRef: e.target.value })} /></Field>
          <Field label="Episode reference"><input required readOnly={!!p} maxLength={60} className={field} value={ids.episodeRef} onChange={(e) => setIds({ ...ids, episodeRef: e.target.value })} /></Field>
        </div>
        <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-plum-600" checked={custom} onChange={(e) => setCustom(e.target.checked)} />Use this patient's own thresholds instead of the standard ones (SpO2 red {STANDARD.spo2Red}%, respiratory rate amber {STANDARD.rrAmber})</label>
        {custom && <div className="grid gap-4 md:grid-cols-2">
          <Field label={`SpO2 red at or below (%), CSO limits ${limits.spo2RedMin} to ${limits.spo2RedMax}`}><input type="number" required className={field} value={t.spo2Red || ""} onChange={(e) => setT({ ...t, spo2Red: Number(e.target.value) })} /></Field>
          <Field label={`Respiratory rate amber at or above, CSO limits ${limits.rrAmberMin} to ${limits.rrAmberMax}`}><input type="number" required className={field} value={t.rrAmber || ""} onChange={(e) => setT({ ...t, rrAmber: Number(e.target.value) })} /></Field>
        </div>}
        {custom && laterThanStandard(t) && <Note tone="warn">These thresholds alert later than the standard ones. Say why in the reason below.</Note>}
        {TIER_IDS.map((tier) => <ContactList key={tier} tier={tier} team={team} value={contacts[tier]} onChange={(v) => setContacts({ ...contacts, [tier]: v })} />)}
        <Field label="Why is this plan right for this patient?"><textarea required rows={2} maxLength={2000} className={`${field} py-2`} value={rationale} onChange={(e) => setRationale(e.target.value)} /></Field>
        <div className="max-w-xs"><Field label="Review by"><input type="date" required min={inHours(24).slice(0, 10)} max={inHours(24 * 365).slice(0, 10)} className={field} value={due} onChange={(e) => setDue(e.target.value)} /></Field></div>
        {problem && <Note tone="bad">{problem}</Note>}
        <div className="flex gap-2"><Button kind="primary" type="submit" disabled={act.busy || !!problem}>Save plan</Button><Button onClick={onClose}>Close</Button></div>
      </form>
    </Card>
  );
}

/** Development only: the server has this route only with development sign-in. */
function TryReading({ patientRef, episodeRef }: { patientRef: string; episodeRef: string }) {
  const [r, set] = useState({ spo2: "90", rr: "16", hr: "80" });
  const [out, setOut] = useState<{ notice: string; evaluation: { tier: string; action?: string; cautions: string[] }; alert: Alert | null } | null>(null);
  const act = useAction(async () => undefined);
  const n = (s: string) => (s.trim() === "" ? null : Number(s));
  return (
    <form className="mt-3 rounded-lg border border-dashed border-soft/60 p-3" onSubmit={(e) => { e.preventDefault(); setOut(null); void act.run(async () => setOut(await post("/mdt/demo/readings", { patientRef, episodeRef, spo2: n(r.spo2), rr: n(r.rr), hr: n(r.hr) }))); }}>
      <p className="text-sm font-semibold">Try a made-up reading</p><p className="text-xs text-soft">Development only. Uses the unsigned candidate rule and raises a demo alert. Not approved for patient use. Leave a box empty for a missing reading.</p>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        {([["spo2", "SpO2 (%)"], ["rr", "Respiratory rate"], ["hr", "Heart rate"]] as const).map(([k, l]) => <div key={k} className="w-32"><Field label={l}><input type="number" className={field} value={r[k]} onChange={(e) => set({ ...r, [k]: e.target.value })} /></Field></div>)}
        <Button type="submit" disabled={act.busy}>Send reading</Button>
      </div>
      <div className="mt-3 space-y-2">{act.problem}{out && <Note tone={out.alert ? "warn" : "ok"}><b>{out.evaluation.tier === "GREEN_STABLE" ? "Green, no alert" : TIERS[out.evaluation.tier as AlertingTier].label}.</b> {out.evaluation.action} {out.alert && <a className="underline" href="#/queue">See it in the queue</a>}{out.evaluation.cautions.map((c) => <span key={c} className="block text-xs">{c}</span>)}</Note>}</div>
    </form>
  );
}

/** What happens for a ward patient without a plan of their own. Same source as the alerts use, so it cannot drift. */
export const StandardPlan = () => (
  <Card>
    <h2 className="font-semibold">Standard ward plan</h2>
    <p className="mt-1 text-sm text-soft">This patient has no plan of their own, so these limits and contacts are used. They are the limits a doctor can change for one patient. The ward rule also has fixed ones.</p>
    <p className="mt-3">SpO2 red at <b>{STANDARD.spo2Red}%</b> or below, respiratory rate amber at <b>{STANDARD.rrAmber}</b> or above</p>
    <dl className="mt-3 grid gap-2 text-sm md:grid-cols-[16rem_1fr]">
      {TIER_IDS.map((tier) => <div key={tier} className="contents"><dt className="font-medium">{ICON[tier]} {TIERS[tier].label}</dt>
        <dd>{FALLBACK[tier].map((c) => `${TEAM_ROLES[c.role].label}, ${c.responseSlaMinutes} min`).join(", then ")}</dd></div>)}
    </dl>
  </Card>
);

export function PlanCard({ s, name, rule, startOpen = false, older, team, canSet, onChange }: { s: StoredPlan; rule: Pick<PlanData, "limits" | "ruleVersion">; name?: string | undefined; startOpen?: boolean; older: StoredPlan[]; team: Listed[]; canSet: boolean; onChange: () => void }) {
  const p = s.plan;
  const t = p.customThresholds;
  const who = (c: Contact) => `${TEAM_ROLES[c.role].label}${c.userId ? ` (${team.find((m) => m.userId === c.userId)?.name ?? "named person"})` : ""}, ${c.responseSlaMinutes} min`;
  const overdue = new Date(p.reviewDueUtc) <= new Date();
  return (
    <OpenRow startOpen={startOpen} title={name ? `${name} · ${p.patientId}` : p.patientId} sub={t ? `Own thresholds: SpO2 red ${t.spo2Red}%, respiratory rate amber ${t.rrAmber}` : "Standard thresholds"}
      status={<>{overdue && <Chip tone="bad">! Review overdue</Chip>}{t && laterThanStandard(t) && <Chip tone="warn">! Alerts later than standard</Chip>}</>}
      meta={`Review by ${ukDay(p.reviewDueUtc)}`}>
      <p className="text-soft">{p.episodeId} · version {p.version} · set by {p.setBy.name} ({p.setBy.registration}), {ukTime(p.setAtUtc)}</p>
      <p className="text-soft">Signed by one virtual ward doctor. VTX does not ask for a second signature yet.</p>
      <div className="mt-3 overflow-x-auto"><table className="w-full max-w-3xl text-left text-sm">
        <thead className="text-xs text-soft"><tr><th className="py-1 pr-4 font-normal">Where the numbers come from</th><th className="py-1 pr-4 font-normal">SpO2 red</th><th className="py-1 pr-4 font-normal">Breathing rate amber</th></tr></thead>
        <tbody className="divide-y divide-line border-y border-line">
          <tr><td className="py-2 pr-4">Pathway standard: ward rule {rule.ruleVersion}, for every ward patient</td><td className="py-2 pr-4">{STANDARD.spo2Red}% or below</td><td className="py-2 pr-4">{STANDARD.rrAmber} or above</td></tr>
          <tr><td className="py-2 pr-4">Safety limits: how far a doctor may change them, set by the Clinical Safety Officer</td><td className="py-2 pr-4">{rule.limits.spo2RedMin} to {rule.limits.spo2RedMax}%</td><td className="py-2 pr-4">{rule.limits.rrAmberMin} to {rule.limits.rrAmberMax}</td></tr>
          <tr className="font-semibold"><td className="py-2 pr-4">{t ? "This patient: their own numbers" : "This patient: the standard"}</td><td className="py-2 pr-4">{(t ?? STANDARD).spo2Red}% or below</td><td className="py-2 pr-4">{(t ?? STANDARD).rrAmber} or above</td></tr>
        </tbody>
      </table></div>
      <dl className="mt-3 grid gap-2 text-sm md:grid-cols-[16rem_1fr]">
        {TIER_IDS.map((tier) => <div key={tier} className="contents"><dt className="font-medium">{ICON[tier]} {TIERS[tier].label}</dt><dd>{p.contacts[tier].map(who).join(", then ")}</dd></div>)}
        <dt className="font-medium">Reason</dt><dd>{p.rationale}</dd>
      </dl>
      {older.length > 0 && <details className="mt-3 text-sm"><summary className="cursor-pointer py-2 font-medium">Earlier versions ({older.length})</summary>
        <ul className="space-y-1">{older.map((o) => <li key={o.planId}>Version {o.plan.version}, {ukTime(o.plan.setAtUtc)}, {o.plan.setBy.name}: {o.plan.customThresholds ? `SpO2 red ${o.plan.customThresholds.spo2Red}%, RR amber ${o.plan.customThresholds.rrAmber}` : "standard thresholds"}. {o.plan.rationale}</li>)}</ul></details>}
      {p.patientId.startsWith("SYN-") && <TryReading patientRef={p.patientId} episodeRef={p.episodeId} />}
      {canSet && <Button onClick={onChange}>Change plan</Button>}
    </OpenRow>
  );
}

export function Plans({ me }: { me: Me }) {
  const { data, error, reload } = useGet<PlanData>("/mdt/plans");
  const team = useGet<Listed[]>("/mdt/team");
  const act = useAction(reload);
  const [editing, setEditing] = useState<StoredPlan | "new" | null>(null);
  if (!data || !team.data) return <Loading error={error ?? team.error} />;
  const canSet = team.data.some((m) => m.userId === me.userId && m.roles.includes("VIRTUAL_WARD_MD"));
  const active = data.plans.filter((p) => p.status === "ACTIVE");
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Title sub="Each patient's own thresholds, who to ask and how fast.">Escalation plans</Title>
        {canSet && <Button kind="primary" onClick={() => setEditing("new")}>New plan</Button>}
      </div>
      {!canSet && <p className="text-sm text-soft">Only a virtual ward doctor can set or change a plan.</p>}
      {act.problem}
      {editing && <PlanForm key={editing === "new" ? "new" : editing.planId} from={editing === "new" ? null : editing} limits={data.limits} team={team.data} act={act} onClose={() => setEditing(null)} />}
      <Rows heading="Plans in force" count={active.length} empty="No plans yet. Alerts for patients without a plan use the default contacts and standard thresholds.">
        {active.map((s) => <PlanCard key={s.planId} s={s} rule={data} name={data.names[s.plan.patientId]} older={data.plans.filter((o) => o.status === "SUPERSEDED" && o.plan.episodeId === s.plan.episodeId)} team={team.data!} canSet={canSet} onChange={() => setEditing(s)} />)}
      </Rows>
    </div>
  );
}
