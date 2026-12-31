import { useState, type ReactNode } from "react";
import type { TeamMember, Unavailable } from "@vtx/mod-01-mdt";
import { Button, Note } from "../ui";

export type Listed = TeamMember & { registrationState: "NOT_NEEDED" | "CLEAR" | "NOT_CHECKED" | "CHECK_OUT_OF_DATE" | "REGISTRATION_NOT_CLEAR"; onDuty: boolean };

export const UNAVAILABLE: Record<Unavailable, string> = {
  LEFT_TEAM: "left the team", NO_SIGN_IN: "no portal sign-in", NOT_CHECKED: "register not checked", CHECK_OUT_OF_DATE: "register check out of date",
  REGISTRATION_NOT_CLEAR: "register check not clear", WRONG_ROLE: "no longer has this role", WRONG_PATHWAY: "does not cover this pathway", OFF_DUTY: "off duty",
};

/** Staff read times in UK local time. The server stores UTC. */
export const ukTime = (iso: string) => new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" }).format(new Date(iso));
export const ukDay = (iso: string) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "Europe/London" }).format(new Date(iso));
export const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

export const field = "mt-1 block min-h-11 w-full rounded-lg border border-soft/60 bg-white px-3 text-sm";
export const Field = ({ label, children }: { label: string; children: ReactNode }) => <label className="block text-sm font-medium">{label}{children}</label>;

export function Checks<T extends string>({ legend, options, value, onChange }: { legend: string; options: readonly (readonly [T, string])[]; value: T[]; onChange: (v: T[]) => void }) {
  return (
    <fieldset className="text-sm"><legend className="font-medium">{legend}</legend>
      <div className="mt-1 grid gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
        {options.map(([id, label]) => (
          <label key={id} className="flex min-h-11 items-center gap-2">
            <input type="checkbox" className="size-4 shrink-0 accent-plum-600" checked={value.includes(id)} onChange={(e) => onChange(e.target.checked ? [...value, id] : value.filter((x) => x !== id))} />{label}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

/** Runs one server call at a time, shows a refusal in words, and reloads afterwards. */
export function useAction(reload: () => Promise<unknown>) {
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const run = async (fn: () => Promise<unknown>): Promise<boolean> => {
    setBusy(true); setProblem(null);
    try { await fn(); return true; } catch (e) { setProblem((e as Error).message); return false; } finally { await reload(); setBusy(false); }
  };
  return { busy, run, problem: problem && <Note tone="bad">{problem}</Note> };
}

export function NoteForm({ label, action, busy, onSubmit, onClose, children }: { label: string; action: string; busy: boolean; onSubmit: (note: string) => void; onClose: () => void; children?: ReactNode }) {
  const [note, setNote] = useState("");
  return (
    <form className="mt-3 space-y-3 rounded-lg border border-line bg-plum-25 p-3" onSubmit={(e) => { e.preventDefault(); onSubmit(note); }}>
      {children}
      <Field label={label}><textarea required autoFocus rows={2} maxLength={2000} className={`${field} py-2`} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      <div className="flex gap-2"><Button kind="primary" type="submit" disabled={busy || !note.trim()}>{action}</Button><Button onClick={onClose}>Close</Button></div>
    </form>
  );
}
