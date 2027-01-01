import { useState } from "react";
import { LIKELIHOOD, plainly, risk, SEVERITY, type Hazard } from "@vtx/governance/hazards";
import { post } from "../api";
import { Button, Chip, Note, useGet, type Tone } from "../ui";

export const band: Record<string, Tone> = { LOW: "ok", MODERATE: "warn", HIGH: "bad", UNACCEPTABLE: "bad" };
const field = "mt-1 w-full rounded-lg border border-line bg-white p-2 text-sm";
type Score = { severity: number; likelihood: number };

/** The CSO says which danger to the patient this pathway controls, or adds one. Nothing can be signed before that. */
export function HazardLink({ path, linked, suggested, onDone }: { path: string; linked: Hazard | null; suggested: string | null; onDone: () => Promise<void> }) {
  const register = useGet<Hazard[]>("/governance/hazards").data;
  const [open, setOpen] = useState(!linked);
  const [id, setId] = useState(linked?.id ?? suggested ?? "");
  const offered = register?.filter((h) => !h.software);
  const [n, setN] = useState({ situation: "", controls: "", initial: { severity: 0, likelihood: 0 }, residual: { severity: 0, likelihood: 0 } });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!open) return <Button onClick={() => setOpen(true)}>Change the danger</Button>;
  const adding = id === "new";
  const scored = (s: Score) => s.severity > 0 && s.likelihood > 0;
  const ready = adding ? n.situation.trim().length >= 15 && n.controls.trim().length >= 15 && scored(n.initial) && scored(n.residual) : !!offered?.some((h) => h.id === id);
  const save = async () => {
    setBusy(true); setProblem(null);
    try { await post(`${path}/hazard`, adding ? { hazard: n } : { hazardLogId: id }); await onDone(); setOpen(false); } catch (e) { setProblem((e as Error).message); } finally { setBusy(false); }
  };
  const score = (key: "initial" | "residual", title: string) => {
    const s = n[key], r = scored(s) ? risk(s.severity, s.likelihood) : null;
    return (
      <fieldset>
        <legend className="text-sm font-medium">{title} {r && <Chip tone={band[r.band]!}>{r.band} ({r.score})</Chip>}</legend>
        <div className="grid grid-cols-2 gap-2">{([["severity", "Severity", SEVERITY], ["likelihood", "Likelihood", LIKELIHOOD]] as const).map(([k, l, words]) => (
          <label key={k} className="text-xs text-soft">{l}<select className={`${field} text-ink`} value={s[k] || ""} onChange={(e) => setN({ ...n, [key]: { ...s, [k]: Number(e.target.value) } })}>
            <option value="" disabled>Choose</option>{words.map((w, i) => <option key={w} value={i + 1}>{i + 1} {w}</option>)}
          </select></label>
        ))}</div>
      </fieldset>
    );
  };
  return (
    <form className="space-y-3 rounded-lg border border-line p-3" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <fieldset>
        <legend className="text-sm font-semibold">What danger to the patient does this pathway control? (required)</legend>
        <p className="mt-1 text-xs text-soft">Pick the main one. The Hazards page then shows that a signed pathway controls it.</p>
        {[...(offered ?? []).map((h) => [h.id, plainly(h)] as const), ["new", "Something else. Add it"] as const].map(([value, words]) => (
          <label key={value} className="mt-1 flex cursor-pointer gap-2 rounded-md p-1.5 text-sm hover:bg-plum-25"><input type="radio" name="danger" className="mt-1 shrink-0 accent-plum-600" value={value} checked={id === value} onChange={() => setId(value)} /><span>{words}</span></label>
        ))}
      </fieldset>
      {adding && <>
        <label className="block text-sm font-medium">What could go wrong, and the harm to the patient<textarea rows={3} maxLength={1000} className={field} value={n.situation} onChange={(e) => setN({ ...n, situation: e.target.value })} /></label>
        <label className="block text-sm font-medium">What keeps the risk down<textarea rows={3} maxLength={1000} className={field} value={n.controls} onChange={(e) => setN({ ...n, controls: e.target.value })} /></label>
        {score("initial", "Risk without this pathway")}
        {score("residual", "Risk with this pathway")}
        <p className="text-xs text-soft">It gets the next number in your hazard log and cannot be edited afterwards.</p>
      </>}
      {problem && <Note tone="bad">{problem}</Note>}
      <div className="flex flex-wrap gap-2"><Button type="submit" kind="primary" disabled={busy || !ready}>{adding ? "Add and save" : "Save"}</Button>{linked && <Button onClick={() => setOpen(false)}>Cancel</Button>}</div>
    </form>
  );
}
