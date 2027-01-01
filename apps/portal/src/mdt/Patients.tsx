/** #/patients: everyone on the list, whoever needs something first. */
import { useEffect, useState } from "react";
import type { PatientRow } from "@vtx/mod-01-mdt";
import { ageOn, LEVELS, showNhs } from "@vtx/mod-01-mdt/patient-card";
import { CHECKS, ukDate, usable } from "@vtx/mod-01-mdt/readiness";
import { PATHWAY_IDS, PATHWAYS, type PathwayKey } from "@vtx/mod-01-mdt/roles";
import { Button, Card, Chip, Loading, Note, Title, useGet } from "../ui";
import { PatientForm } from "./PatientForm";
import { field, patientLink, ukDay, ukTime } from "./shared";

const SHOWN = 50;
/** Every word has to match something, so "hassan 1968" and "999 412" both work. */
function matches(p: PatientRow, text: string) {
  const c = p.card;
  const hay = [p.patientRef, c?.name, c?.bornOn, c && ukDay(`${c.bornOn}T12:00:00Z`), c?.nhsNumber, c && showNhs(c.nhsNumber), ...(c?.pathways.map((x) => x.condition) ?? [])].join(" ").toLowerCase();
  return text.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}

const cell = "py-3 pr-4 align-top";

export function Patients() {
  const { data, error, reload } = useGet<PatientRow[]>("/mdt/patients");
  const [text, setText] = useState("");
  const [pathway, setPathway] = useState<PathwayKey | "all">("all");
  const [adding, setAdding] = useState(false);
  useEffect(() => { const id = setInterval(() => void reload(), 30_000); return () => clearInterval(id); }, [reload]);
  if (!data) return <Loading error={error} />;
  const on = (p: PatientRow, k: PathwayKey | "all") => k === "all" || !!p.card?.pathways.some((x) => x.pathway === k);
  const found = data.filter((p) => on(p, pathway) && matches(p, text));
  const today = ukDate(new Date());
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3"><Title>Patients</Title>{!adding && <Button kind="primary" onClick={() => setAdding(true)}>Add a patient</Button>}</div>
      {error && <Note tone="bad">This list may be out of date. {error}</Note>}
      {adding && <PatientForm patientRef={null} version={0} card={null} onClose={() => setAdding(false)} onSaved={(ref) => { window.location.hash = patientLink(ref); }} />}
      <input type="search" aria-label="Find a patient" placeholder="Name, date of birth or NHS Number" value={text} onChange={(e) => setText(e.target.value)} className={`${field} max-w-md`} />
      <div role="group" aria-label="Pathway" className="flex flex-wrap gap-x-6 border-b border-line">
        {(["all", ...PATHWAY_IDS] as const).map((k) => (
          <button key={k} type="button" aria-pressed={pathway === k} onClick={() => setPathway(k)}
            className={`-mb-px min-h-11 border-b-2 text-sm ${pathway === k ? "border-plum-600 font-semibold text-plum-600" : "border-transparent text-soft hover:text-ink"}`}>
            {k === "all" ? "All" : PATHWAYS[k]} ({data.filter((p) => on(p, k)).length})
          </button>
        ))}
      </div>
      <Card>
        {found.length ? (
          <table className="w-full text-left text-sm">
            <thead className="sr-only md:not-sr-only"><tr className="text-soft">{["Patient", "Now", "Condition", "Key results", "Next"].map((h) => <th key={h} scope="col" className="pb-2 font-normal">{h}</th>)}</tr></thead>
            <tbody>
              {found.slice(0, SHOWN).map((p) => {
                const l = LEVELS[p.level];
                return (
                  <tr key={p.patientRef} className="block border-t border-line py-2 md:table-row md:py-0">
                    <td className={`${cell} block py-1 md:table-cell md:py-3`}>
                      <a href={patientLink(p.patientRef)} className="inline-flex min-h-11 flex-col justify-center hover:underline md:min-h-0"><b className="text-[15px] font-semibold text-plum-600">{p.card?.name ?? p.patientRef}</b></a>
                      <span className="block text-soft">{p.card ? `${ageOn(p.card.bornOn, today)} years` : "Details not added yet"}</span>{p.card && <span className="block whitespace-nowrap text-soft">{p.patientRef}</span>}
                    </td>
                    <td className={`${cell} block py-1 md:table-cell md:py-3`}>{p.level === "NONE" ? <span className="text-soft">{l.label}</span> : <Chip tone={l.tone}>{l.icon} {l.label}</Chip>}{p.why && <span className="mt-1 block max-w-56 text-soft">{p.why}</span>}</td>
                    <td className={`${cell} block py-1 md:table-cell md:py-3`}>{[...new Set(p.card?.pathways.map((x) => x.condition))].map((x) => <span key={x} className="block">{x}</span>)}</td>
                    <td className={`${cell} block py-1 md:table-cell md:py-3`}>{p.measures.map((r) => <span key={r.code} className="block">{CHECKS[r.code].label}: {usable(r) === null ? "not usable" : `${r.value}${CHECKS[r.code].unit === "%" ? "%" : ""}`}</span>)}</td>
                    <td className={`${cell} block py-1 md:table-cell md:py-3`}>{p.next ? <><span className="block">{p.next.title}</span>{p.next.dueAtUtc && <span className="block text-soft">Due {ukTime(p.next.dueAtUtc)}</span>}</> : <span className="text-soft">Nothing open</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : <p className="text-sm">{text ? "No patient matches that." : "No patients on this pathway."}</p>}
        {found.length > SHOWN && <p className="mt-3 text-sm text-soft">Showing the first {SHOWN} of {found.length}. Search to find the others.</p>}
      </Card>
    </div>
  );
}
