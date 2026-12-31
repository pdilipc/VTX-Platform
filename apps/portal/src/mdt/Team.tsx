import { useState } from "react";
import { confirmationsFor, needsRegistration, PATHWAYS, REGULATORS, TEAM_ROLES, type PathwayKey, type Regulator, type TeamRole } from "@vtx/mod-01-mdt/roles";
import { post, type Me } from "../api";
import { Button, Card, Chip, Loading, Title, useGet } from "../ui";
import { Checks, Field, field, inHours, ukDay, ukTime, useAction, type Listed } from "./shared";

type Act = ReturnType<typeof useAction>;
interface SignIn { userId: string; name: string; registration: string }
const REGISTER_LINKS: Record<Regulator, string> = {
  GMC: "https://www.gmc-uk.org/registers", NMC: "https://www.nmc.org.uk/registration/search-the-register/",
  HCPC: "https://www.hcpc-uk.org/check-the-register/", GPhC: "https://www.pharmacyregulation.org/registers/pharmacist",
};
const roleOptions = Object.entries(TEAM_ROLES).map(([id, r]) => [id as TeamRole, r.label] as const);
const pathwayOptions = Object.entries(PATHWAYS) as [PathwayKey, string][];

function MemberForm({ m, signIns, act, onClose }: { m: Listed | null; signIns: SignIn[]; act: Act; onClose: () => void }) {
  const [name, setName] = useState(m?.name ?? "");
  const [roles, setRoles] = useState<TeamRole[]>(m?.roles ?? []);
  const [pathways, setPathways] = useState<PathwayKey[]>(m?.pathways ?? []);
  const [regulator, setRegulator] = useState<Regulator | "">(m?.registration?.regulator ?? "");
  const [number, setNumber] = useState(m?.registration?.number ?? "");
  const [userId, setUserId] = useState(m?.userId ?? "");
  const [active, setActive] = useState(m?.active ?? true);
  const save = () => act.run(() => post(m ? `/mdt/team/${m.memberId}` : "/mdt/team", {
    name, roles, pathways, userId: userId || null, registration: regulator ? { regulator, number } : null, ...(m ? { active } : {}),
  })).then((ok) => { if (ok) onClose(); });
  return (
    <form className="mt-3 space-y-4 rounded-lg border border-line bg-plum-25 p-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Name"><input required className={field} maxLength={200} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label="Portal sign-in"><select className={field} value={userId} onChange={(e) => setUserId(e.target.value)}><option value="">None (cannot be given work)</option>{signIns.map((s) => <option key={s.userId} value={s.userId}>{s.name} ({s.registration})</option>)}</select></Field>
      </div>
      <Checks legend="Roles" options={roleOptions} value={roles} onChange={setRoles} />
      <Checks legend="Pathways covered" options={pathwayOptions} value={pathways} onChange={setPathways} />
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="Professional register"><select required={needsRegistration(roles)} className={field} value={regulator} onChange={(e) => setRegulator(e.target.value as Regulator)}><option value="">None</option>{REGULATORS.map((r) => <option key={r}>{r}</option>)}</select></Field>
        {regulator && <Field label="Registration number"><input required className={field} maxLength={30} value={number} onChange={(e) => setNumber(e.target.value)} /></Field>}
      </div>
      {m && <label className="flex min-h-11 items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-plum-600" checked={active} onChange={(e) => setActive(e.target.checked)} />In the team (untick when someone leaves)</label>}
      {m?.check && <p className="text-sm text-soft">Changing the roles or registration clears the register check, and it has to be done again.</p>}
      <div className="flex gap-2"><Button kind="primary" type="submit" disabled={act.busy || !roles.length || !pathways.length}>Save</Button><Button onClick={onClose}>Close</Button></div>
    </form>
  );
}

function CheckForm({ m, act, onClose }: { m: Listed; act: Act; onClose: () => void }) {
  const [outcome, setOutcome] = useState("");
  const [due, setDue] = useState("");
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const confirm = confirmationsFor(m.roles);
  const save = () => act.run(() => post(`/mdt/team/${m.memberId}/register-check`, { outcome, confirmed, nextCheckDue: `${due}T12:00:00Z` })).then((ok) => { if (ok) onClose(); });
  return (
    <form className="mt-3 space-y-4 rounded-lg border border-line bg-plum-25 p-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p className="text-sm">Look up <b>{m.registration!.number}</b> on the <a className="text-plum-600 underline" target="_blank" rel="noreferrer" href={REGISTER_LINKS[m.registration!.regulator]}>{m.registration!.regulator} register</a>, check the name matches, then record what it shows. VTX does not look it up for you.</p>
      <div className="grid gap-4 md:grid-cols-2">
        <Field label="The register shows"><select required className={field} value={outcome} onChange={(e) => setOutcome(e.target.value)}><option value="">Choose…</option><option value="CLEAR">Registered, no restrictions</option><option value="RESTRICTED">Restrictions, conditions or suspension</option><option value="NOT_FOUND">Not found, or a different name</option></select></Field>
        <Field label="Check again by (within 12 months)"><input required type="date" className={field} min={inHours(24).slice(0, 10)} max={inHours(24 * 365).slice(0, 10)} value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      </div>
      {outcome === "CLEAR" && confirm.length > 0 && <Checks legend="Also confirm" options={confirm.map((c) => [c, c] as const)} value={confirmed} onChange={setConfirmed} />}
      <div className="flex gap-2"><Button kind="primary" type="submit" disabled={act.busy}>Record check</Button><Button onClick={onClose}>Close</Button></div>
    </form>
  );
}

function RegisterChip({ m }: { m: Listed }) {
  if (m.registrationState === "NOT_NEEDED") return <Chip>No register needed</Chip>;
  if (m.registrationState === "CLEAR") return <Chip tone="ok">✓ Checked, next by {ukDay(m.check!.nextCheckDueUtc)}</Chip>;
  if (m.registrationState === "REGISTRATION_NOT_CLEAR") return <Chip tone="bad">! {m.check!.outcome === "RESTRICTED" ? "Restricted" : "Not found on register"}</Chip>;
  return <Chip tone="warn">? {m.registrationState === "NOT_CHECKED" ? "Not checked yet" : "Check out of date"}</Chip>;
}

function Member({ m, me, manage, signIns, act }: { m: Listed; me: Me; manage: boolean; signIns: SignIn[]; act: Act }) {
  const [form, setForm] = useState<"edit" | "check" | null>(null);
  const self = m.userId === me.userId;
  const duty = (until: string | null) => void act.run(() => post(`/mdt/team/${m.memberId}/duty`, { until }));
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-60 flex-1">
          <p className="font-semibold">{m.name}{self && " (you)"}</p>
          <p className="mt-0.5 text-sm">{m.roles.map((r) => TEAM_ROLES[r].label).join(", ")}</p>
          <p className="mt-0.5 text-sm text-soft">{m.registration ? `${m.registration.regulator} ${m.registration.number} · ` : ""}{m.pathways.map((p) => PATHWAYS[p]).join(", ")}</p>
          {m.check && <p className="mt-0.5 text-xs text-soft">Register checked by {m.check.checkedBy.name}, {ukDay(m.check.checkedAtUtc)}</p>}
        </div>
        <div className="flex flex-wrap gap-1.5">
          {!m.active && <Chip>Left the team</Chip>}
          <RegisterChip m={m} />
          {m.active && (m.onDuty ? <Chip tone="ok">● On duty until {ukTime(m.onDutyUntilUtc!)}</Chip> : <Chip>○ Off duty</Chip>)}
          {m.active && !m.userId && <Chip tone="warn">? No sign-in</Chip>}
        </div>
      </div>
      {manage && (
        <div className="mt-2 flex flex-wrap gap-2">
          {!self && m.registration && <Button onClick={() => setForm("check")}>Record register check</Button>}
          {m.active && (m.onDuty ? <Button disabled={act.busy} onClick={() => duty(null)}>Set off duty</Button> : <Button disabled={act.busy} onClick={() => duty(inHours(8))}>On duty for 8 hours</Button>)}
          {!self && <Button onClick={() => setForm("edit")}>Edit</Button>}
        </div>
      )}
      {form === "edit" && <MemberForm m={m} signIns={signIns} act={act} onClose={() => setForm(null)} />}
      {form === "check" && <CheckForm m={m} act={act} onClose={() => setForm(null)} />}
    </li>
  );
}

function TeamList({ me, signIns, manage }: { me: Me; signIns: SignIn[]; manage: boolean }) {
  const { data, error, reload } = useGet<Listed[]>("/mdt/team");
  const act = useAction(reload);
  const [adding, setAdding] = useState(false);
  const [role, setRole] = useState<TeamRole | "">("");
  if (!data) return <Loading error={error} />;
  const shown = data.filter((m) => !role || m.roles.includes(role)).sort((a, b) => Number(b.active) - Number(a.active));
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <Title sub="Who is in the MDT, what they are registered to do, and who is on duty.">Team directory</Title>
        {manage && <Button kind="primary" onClick={() => setAdding(true)}>Add person</Button>}
      </div>
      {act.problem}
      {adding && <Card><h2 className="font-semibold">Add person</h2><MemberForm m={null} signIns={signIns} act={act} onClose={() => setAdding(false)} /></Card>}
      <Card>
        <div className="max-w-xs"><Field label="Show role"><select className={field} value={role} onChange={(e) => setRole(e.target.value as TeamRole)}><option value="">All roles</option>{roleOptions.map(([id, l]) => <option key={id} value={id}>{l}</option>)}</select></Field></div>
        {shown.length ? <ul className="mt-2 divide-y divide-line">{shown.map((m) => <Member key={m.memberId} m={m} me={me} manage={manage} signIns={signIns} act={act} />)}</ul> : <p className="mt-4 text-sm">Nobody in the directory has this role.</p>}
      </Card>
    </div>
  );
}

function ManagedTeam({ me }: { me: Me }) {
  const { data, error } = useGet<SignIn[]>("/mdt/sign-ins");
  return data ? <TeamList me={me} signIns={data} manage /> : <Loading error={error} />;
}
export const Team = ({ me }: { me: Me }) => me.permissions.includes("directory:manage") ? <ManagedTeam me={me} /> : <TeamList me={me} signIns={[]} manage={false} />;
