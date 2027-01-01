/** "Simulate workflow", as in the V3.1 prototype. Demo only: it signs in as each person in turn and does their step for real. */
import { useEffect, useState } from "react";
import type { NextHolder, PatientPage as Page } from "@vtx/mod-01-mdt";
import { isWalk, WALKS, walkStep, walkTotals, type Walk } from "@vtx/mod-01-mdt/walkthrough";
import { demoSignIn, get, post } from "../api";
import { Button } from "../ui";

const KEY = "vtx-walkthrough", PATIENT = "SYN-0017", NURSE = "u-okafor", PAGE = `/mdt/patients/${PATIENT}`;
/** The walk-through this tab is in, if any. */
export const walking = (): Walk | null => { const w = sessionStorage.getItem(KEY); return isWalk(w) ? w : null; };

async function start(walk: Walk) {
  const show = await demoSignIn(NURSE);
  await post("/dev/repeat-signal", { restart: true });
  sessionStorage.setItem(KEY, walk);
  window.location.hash = `/patients/${PATIENT}`;
  show();
}

/** The button in the page header, and the list of walk-throughs. Hidden where demo sign-in is off. */
export function WalkMenu() {
  const [demo, setDemo] = useState(false), [shown, setShown] = useState(false), [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  useEffect(() => { get("/auth/dev-staff").then(() => setDemo(true), () => setDemo(false)); }, []);
  useEffect(() => { const f = (e: KeyboardEvent) => { if (e.key === "Escape") setShown(false); }; window.addEventListener("keydown", f); return () => window.removeEventListener("keydown", f); }, []);
  if (!demo) return null;
  return (
    <div className="relative">
      <Button aria-expanded={shown} onClick={() => setShown(!shown)}>Simulate workflow</Button>
      {shown && <div role="dialog" aria-label="Simulate workflow" className="absolute right-0 z-30 mt-2 w-80 max-w-[calc(100vw-2rem)] rounded-lg border border-line bg-white p-4 shadow-lg">
        <div className="flex items-start gap-3"><div className="mr-auto"><h2 className="font-semibold">Patient alert management</h2><p className="text-soft">Arthur B., from the overnight signal to the closed loop. It starts a new example.</p></div><button type="button" aria-label="Close" className="min-h-6 px-1" onClick={() => setShown(false)}>✕</button></div>
        <ul className="mt-2 divide-y divide-line">{(Object.keys(WALKS) as Walk[]).map((w) => (
          <li key={w}><button type="button" disabled={busy} className="w-full py-3 text-left hover:bg-plum-25" onClick={() => { setBusy(true); setProblem(null); start(w).catch((e: Error) => { setProblem(e.message); setBusy(false); }); }}><b className="font-semibold text-plum-600">{WALKS[w].label}</b><span className="block text-soft">{WALKS[w].about}</span></button></li>
        ))}</ul>
        {problem && <p role="alert" className="text-bad">! {problem}</p>}
      </div>}
    </div>
  );
}

/** The bar at the foot of Arthur's page: whose turn it is, what they do, and Next. */
export function WalkBar({ d, who }: { d: Page; who: string }) {
  const [walk, setWalk] = useState(walking), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const v = d.loop, shown = !!walk && d.patientRef === PATIENT && !!v, stay = d.stay, seen = (v?.seen ?? 0) + (v?.rehab?.seen ?? 0) + (stay?.seen ?? 0);
  const onWard = !!stay && v?.phase === "CLOSED" && (v.rehab?.seen ?? 0) > 2;
  // The first step starts with the signal at the top of the page. After that the form is what matters.
  useEffect(() => { if (shown && seen > 1) (document.getElementById(onWard ? "ward-stay" : "next-step") ?? document.getElementById("next-step"))?.scrollIntoView({ block: "start" }); }, [shown, seen, onWard]);
  if (!shown || !v || !walk) return null;
  const step = walkStep(v, walk, d.card, new Date(), stay), closed = v.phase === "CLOSED" && !step;
  // After the plan, the turn passes to the rehab decision.
  const on = step?.on === "rehab" ? v.rehab! : v, back = step?.kind === "ACCEPT_BACK";
  const ward = step?.on === "ward" && stay ? { name: back ? "J. Patel RN" : stay.lead, demoUserId: back ? "u-jpatel" : "u-rao", mine: back ? stay.canAccept : stay.canStepDown } : null;
  const holder = ward ?? on.holder, mine = holder?.mine ?? false;
  const run = (f: () => Promise<unknown>) => { setBusy(true); setProblem(null); f().catch((e: Error) => { setProblem(e.message); setBusy(false); }); };
  const leave = () => { sessionStorage.removeItem(KEY); setWalk(null); };
  const next = async () => {
    if (!mine) { if (!holder?.demoUserId) throw new Error("Nobody who can do this step is on duty. Sign in as the MDT coordinator and put someone on duty."); return (await demoSignIn(holder.demoUserId))(); }
    if (ward) {
      await post(step!.kind === "REVIEW" ? `${PAGE}/ward/REVIEW` : `${PAGE}/${back ? "accept-back" : "step-down"}`, step!.kind === "REVIEW" ? { seen: stay!.seen, ...step!.body } : back ? undefined : step!.body);
      return (await demoSignIn(step!.kind === "STEP_DOWN" ? "u-jpatel" : back ? NURSE : "u-rao"))();
    }
    const r = await post<{ next: NextHolder | null }>(`${PAGE}/${step!.on}/${step!.kind}`, { episodeRef: on.episodeRef, seen: on.seen, ...step!.body });
    // The nurse closing the alert hands the rehab decision to its lead, so look who holds it.
    const after = step!.kind === "ACK" ? (await get<Page>(PAGE)).loop?.rehab?.holder?.demoUserId : null;
    (await demoSignIn(r.next?.demoUserId ?? after ?? NURSE))();
  };
  const t = walkTotals(v);
  return <>
    <div aria-hidden="true" className="h-44 md:h-28" />
    <section aria-label="Workflow simulation" className="fixed inset-x-2 bottom-2 z-20 mx-auto max-w-4xl rounded-lg border border-line bg-white p-4 text-sm shadow-lg md:left-60">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="min-w-0 flex-1 basis-72" aria-live="polite">
          <p className="text-xs text-soft">{WALKS[walk].label}{step && ` · step ${step.n} of ${step.of}`}</p>
          <p className="font-semibold">{closed ? "Loop closed" : mine ? who : `Waiting for ${holder?.name ?? "someone"}`}</p>
          <p>{closed && walk === "WARD" ? "Arthur is back on his pathway. The alert, the ward stay and the handover back are now stored records." : closed ? `${t.steps} ${t.steps === 1 ? "step" : "steps"}, ${t.people} ${t.people === 1 ? "person" : "people"}, ${t.handovers} ${t.handovers === 1 ? "handover" : "handovers"}. Everything above is now a stored record.` : step ? step.say : "You took a different route from this walk-through. Carry on by hand, or start again."}</p>
          {problem && <p role="alert" className="text-bad">! {problem}</p>}
        </div>
        <div className="flex gap-2">
          {step && <Button kind="primary" disabled={busy} onClick={() => run(next)}>{busy ? "Working…" : mine ? "Next" : `Carry on as ${holder?.name ?? "them"}`}</Button>}
          <Button disabled={busy} onClick={() => run(() => start(walk))}>Start again</Button>
          <Button disabled={busy} onClick={leave}>{closed ? "Explore from here" : "Leave"}</Button>
        </div>
      </div>
    </section>
  </>;
}
