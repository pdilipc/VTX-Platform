/** "Switch role", as in the V3.1 prototype. Demo only: one click signs in as someone else. What was done so far stays. */
import { useEffect, useRef, useState } from "react";
import { demoSignIn, get, type Me } from "../api";
import { Button } from "../ui";
import { DEMO_ROLES, GROUPS, type Group } from "./roles";

/** A panel that closes with Escape or a click outside it. */
export function usePanel() {
  const [shown, setShown] = useState(false), box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!shown) return;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setShown(false); }, away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setShown(false); };
    window.addEventListener("keydown", key); window.addEventListener("pointerdown", away);
    return () => { window.removeEventListener("keydown", key); window.removeEventListener("pointerdown", away); };
  }, [shown]);
  return { shown, setShown, box };
}
export const PANEL = "fixed inset-x-2 top-16 z-30 max-h-[calc(100vh-5rem)] overflow-y-auto rounded-lg border border-line bg-white p-4 shadow-lg md:absolute md:inset-x-auto md:top-auto md:right-0 md:mt-2 md:w-96";

interface Person { userId: string; role: string; name: string }

/** Stay on the page when the new person may open it. Visiting staff may open a patient only on the day of their visit. */
async function switchTo(userId: string) {
  const show = await demoSignIn(userId), patient = /^#\/patients\/(SYN-[^/]+)$/.exec(window.location.hash)?.[1];
  const may = show.me.permissions.includes("task:own") ? !patient || await get(`/mdt/patients/${patient}`).then(() => true, () => false) : false;
  if (!may) window.location.hash = show.me.permissions.includes("task:own") ? "/today" : "";
  show();
}

export function SwitchRole({ me }: { me: Me }) {
  const [staff, setStaff] = useState<Me[] | null>(null), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const { shown, setShown, box } = usePanel();
  useEffect(() => { get<Me[]>("/auth/dev-staff").then(setStaff, () => setStaff(null)); }, []);
  if (!staff) return null;
  const ready = DEMO_ROLES.filter((r) => r.state === "READY" && staff.some((s) => s.userId === r.userId));
  const groups: [string, Person[]][] = [
    ...(Object.keys(GROUPS) as Group[]).map((g): [string, Person[]] => [GROUPS[g], ready.filter((r) => r.group === g).map((r) => ({ userId: r.userId!, role: r.role, name: r.name ?? "" }))]),
    ["Older test accounts", staff.filter((s) => !DEMO_ROLES.some((r) => r.userId === s.userId)).map((s) => ({ userId: s.userId, role: s.jobTitle, name: s.name }))],
  ];
  const pick = (userId: string) => { setBusy(true); setProblem(null); switchTo(userId).catch((e: Error) => { setProblem(e.message); setBusy(false); }); };
  return (
    <div className="relative" ref={box}>
      <Button aria-expanded={shown} onClick={() => setShown(!shown)}>Switch role</Button>
      {shown && <div role="dialog" aria-label="Switch role" className={PANEL}>
        <div className="flex items-start gap-3"><div className="mr-auto"><h2 className="font-semibold">Switch role</h2><p className="text-soft">The demo keeps its current state.</p></div><button type="button" aria-label="Close" className="min-h-6 px-1" onClick={() => setShown(false)}>✕</button></div>
        {problem && <p role="alert" className="text-bad">! {problem}</p>}
        <div className="mt-2 divide-y divide-line border-y border-line">{groups.filter(([, l]) => l.length).map(([label, list]) => (
          <details key={label} open={list.some((r) => r.userId === me.userId)}>
            <summary className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold hover:bg-plum-25"><span className="mr-auto">{label}</span><span className="font-normal text-soft">{list.length}</span><span aria-hidden="true" className="w-4 text-center text-soft">⌄</span></summary>
            <ul className="pb-2">{list.map((r) => { const now = r.userId === me.userId; return (
              <li key={r.userId}><button type="button" disabled={busy || now} aria-current={now || undefined} onClick={() => pick(r.userId)} className={`flex min-h-11 w-full items-center gap-3 rounded-md px-3 py-1 text-left ${now ? "bg-plum-50" : "hover:bg-plum-25"}`}>
                <span className="min-w-0 flex-1"><b className="block font-semibold">{r.role}</b><span className="block text-soft">{r.name}</span></span>{now && <span className="text-plum-600">✓ Current</span>}</button></li>); })}</ul>
          </details>))}</div>
      </div>}
    </div>
  );
}
