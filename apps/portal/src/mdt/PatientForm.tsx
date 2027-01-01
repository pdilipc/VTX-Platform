/** Add a patient, or change their details. Saving keeps the earlier version. */
import { useState } from "react";
import { CARD_LABELS, CARD_TEXT, cardProblem, SEXES, showNhs, type PatientCard } from "@vtx/mod-01-mdt/patient-card";
import { ukDate } from "@vtx/mod-01-mdt/readiness";
import { PATHWAY_IDS, PATHWAYS } from "@vtx/mod-01-mdt/roles";
import { post } from "../api";
import { Button, Card, Note, useGet } from "../ui";
import { Checks, Field, field, useAction, type Listed } from "./shared";

const EMPTY: PatientCard = { name: "", bornOn: "", sex: "Not stated", nhsNumber: "", allergies: "", respect: "", pathways: [], careTeam: [], gp: "", nextOfKin: "", phone: "", address: "", communication: "", access: "", consentMonitoring: null, consentGpSharing: null };
const CONSENT = [["", "Not asked yet"], ["true", "Yes"], ["false", "No"]] as const;

export function PatientForm({ patientRef, version, card, onClose, onSaved }: { patientRef: string | null; version: number; card: PatientCard | null; onClose: () => void; onSaved: (ref: string) => void }) {
  const team = useGet<Listed[]>("/mdt/team");
  const [f, set] = useState<PatientCard>(() => card ? { ...card, nhsNumber: showNhs(card.nhsNumber) } : EMPTY);
  const [problem, setProblem] = useState<string | null>(null);
  const act = useAction(async () => undefined);
  const text = (k: "name" | "bornOn" | "nhsNumber" | "allergies" | "respect" | (typeof CARD_TEXT)[number]) => ({ className: field, value: f[k], onChange: (e: { target: { value: string } }) => set({ ...f, [k]: e.target.value }) });
  const save = () => {
    const p = cardProblem(f, ukDate(new Date()));
    setProblem(p);
    if (!p) void act.run(async () => { const saved = await post<{ patientRef: string }>("/mdt/patients", { patientRef, basedOnVersion: version, card: f }); onSaved(saved.patientRef); });
  };
  return (
    <Card><h2 className="font-semibold">{patientRef ? "Change details" : "Add a patient"}</h2>
      <p className="mt-1 text-sm text-soft">Made-up patients only. Use a test NHS Number that starts with 999.</p>
      <form noValidate className="mt-4 grid gap-4 md:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save(); }}>
        <Field label="Name"><input maxLength={200} {...text("name")} /></Field>
        <Field label="NHS Number"><input inputMode="numeric" maxLength={14} {...text("nhsNumber")} /></Field>
        <Field label="Date of birth"><input type="date" max={ukDate(new Date())} {...text("bornOn")} /></Field>
        <Field label="Sex"><select className={field} value={f.sex} onChange={(e) => set({ ...f, sex: e.target.value as PatientCard["sex"] })}>{SEXES.map((s) => <option key={s}>{s}</option>)}</select></Field>
        <Field label={'Allergies (write "None known" if there are none)'}><input maxLength={500} {...text("allergies")} /></Field>
        <Field label="ReSPECT or advance care plan"><input maxLength={500} {...text("respect")} /></Field>
        {PATHWAY_IDS.map((k) => {
          const mine = f.pathways.find((p) => p.pathway === k);
          const others = f.pathways.filter((p) => p.pathway !== k);
          return (
            <div key={k}>
              <label className="flex min-h-11 items-center gap-2 text-sm font-medium"><input type="checkbox" className="size-4 accent-plum-600" checked={!!mine} onChange={(e) => set({ ...f, pathways: e.target.checked ? [...others, { pathway: k, condition: "" }] : others })} />On the {PATHWAYS[k]} pathway</label>
              {mine && <Field label={`Condition, ${PATHWAYS[k]}`}><input maxLength={200} className={field} value={mine.condition} onChange={(e) => set({ ...f, pathways: f.pathways.map((p) => (p === mine ? { ...p, condition: e.target.value } : p)) })} /></Field>}
            </div>
          );
        })}
        <div className="md:col-span-2"><Checks legend="Care team" options={(team.data ?? []).filter((m) => m.active || f.careTeam.includes(m.memberId)).map((m) => [m.memberId, m.name] as const)} value={f.careTeam} onChange={(careTeam) => set({ ...f, careTeam })} /></div>
        {CARD_TEXT.map((k) => <Field key={k} label={CARD_LABELS[k]}><input maxLength={300} {...text(k)} /></Field>)}
        {([["consentMonitoring", "Agrees to monitoring"], ["consentGpSharing", "Agrees to sharing with the GP"]] as const).map(([k, label]) => (
          <Field key={k} label={label}><select className={field} value={f[k] === null ? "" : String(f[k])} onChange={(e) => set({ ...f, [k]: e.target.value === "" ? null : e.target.value === "true" })}>{CONSENT.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></Field>
        ))}
        <div className="space-y-3 md:col-span-2">{problem && <Note tone="bad">{problem}</Note>}{act.problem}
          <div className="flex gap-2"><Button kind="primary" type="submit" disabled={act.busy}>Save</Button><Button onClick={onClose}>Close</Button></div></div>
      </form>
    </Card>
  );
}
