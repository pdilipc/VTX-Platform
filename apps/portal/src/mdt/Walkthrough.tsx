/**
 * "Simulate workflow", as in the V3.1 prototype: numbered workflows with scenarios, Next and Back. Demo only. It signs in as each
 * person in turn and does their step for real. Records cannot be taken back, so Back and a new start play a new example up to that step.
 */
import { useEffect, useState } from "react";
import type { PatientPage as Page } from "@vtx/mod-01-mdt";
import { FLOWS, flowSteps, isFlow, isWalk, nextFlow, storyLength, storyTime, walkStep, walkTotals, type Flow, type Walk } from "@vtx/mod-01-mdt/walkthrough";
import { demoSignIn, get, post } from "../api";
import { PANEL, usePanel } from "../signin/SwitchRole";
import { Button } from "../ui";

const KEY = "vtx-walkthrough", PATIENT = "SYN-0017", NURSE = "u-okafor", PAGE = `/mdt/patients/${PATIENT}`, FLOW_IDS = Object.keys(FLOWS) as Flow[];
const saved = (): { flow: Flow; walk: Walk } | null => { const [f, w] = (sessionStorage.getItem(KEY) ?? "").split(" "); return isFlow(f ?? null) && isWalk(w ?? null) ? { flow: f as Flow, walk: w as Walk } : null; };
/** The walk-through this tab is in, if any. */
export const walking = (): Walk | null => saved()?.walk ?? null;
const scenarios = (f: Flow) => Object.entries(FLOWS[f].scenarios) as [Walk, string][];

const load = () => get<Page>(PAGE), stepOf = (d: Page, walk: Walk) => (d.loop ? walkStep(d.loop, walk, d.card, new Date(), d.stay) : null);
type Step = NonNullable<ReturnType<typeof stepOf>>;
/** Who does this step. */
function holderOf(d: Page, s: Step) {
  if (s.on === "ward") return s.kind === "ACCEPT_BACK" ? { name: "J. Patel RN", demoUserId: "u-jpatel", mine: !!d.stay?.canAccept } : { name: d.stay!.lead, demoUserId: "u-rao", mine: !!d.stay?.canStepDown };
  return (s.on === "rehab" ? d.loop!.rehab! : d.loop!).holder;
}
async function doStep(d: Page, s: Step) {
  if (s.on === "ward") return post(s.kind === "REVIEW" ? `${PAGE}/ward/REVIEW` : `${PAGE}/${s.kind === "ACCEPT_BACK" ? "accept-back" : "step-down"}`, s.kind === "REVIEW" ? { seen: d.stay!.seen, ...s.body } : s.kind === "ACCEPT_BACK" ? undefined : s.body);
  const on = s.on === "rehab" ? d.loop!.rehab! : d.loop!;
  return post(`${PAGE}/${s.on}/${s.kind}`, { episodeRef: on.episodeRef, seen: on.seen, ...s.body });
}
/** Does every step before `from` as the person who holds it, and any the workflow leaves out. Then it shows the page to whoever is next, or to the nurse at the end. */
async function play(flow: Flow, walk: Walk, from: number) {
  const steps = flowSteps(flow, walk), last = steps.at(-1)!;
  let show = null as Awaited<ReturnType<typeof demoSignIn>> | null;
  try {
    for (;;) {
      let d = await load().catch(() => null), s = d && stepOf(d, walk);
      // Visiting staff see only their own part, or nothing once the visit is done. The nurse sees who is next.
      if (!d || !s || (s.n <= last && !holderOf(d, s)?.demoUserId)) { show = await demoSignIn(NURSE); d = await load(); s = stepOf(d, walk); }
      if (!s || s.n > last) { show = await demoSignIn(NURSE); return; }
      const who = holderOf(d, s), stop = s.n >= from && steps.includes(s.n);
      if (!who?.demoUserId) throw new Error("Nobody who can do this step is on duty. Sign in as the MDT coordinator and put someone on duty.");
      if (stop || !who.mine) show = await demoSignIn(who.demoUserId);
      if (stop) return;
      if (!who.mine) { d = await load(); s = stepOf(d, walk)!; }
      await doStep(d, s);
    }
  } finally {
    // Only now, so that nobody sees the page half way.
    if (show) { window.location.hash = `/patients/${PATIENT}`; show(); }
  }
}
async function start(flow: Flow, walk: Walk, at = 0) {
  await demoSignIn(NURSE);
  await post("/dev/repeat-signal", { restart: true });
  sessionStorage.setItem(KEY, `${flow} ${walk}`);
  await play(flow, walk, flowSteps(flow, walk)[at]!);
}

/** The button in the page header, and the list of workflows. Hidden where demo sign-in is off. */
export function WalkMenu() {
  const [demo, setDemo] = useState(false), [busy, setBusy] = useState<Flow | null>(null), [problem, setProblem] = useState<string | null>(null);
  const { shown, setShown, box } = usePanel(), on = saved();
  useEffect(() => { get("/auth/dev-staff").then(() => setDemo(true), () => setDemo(false)); }, []);
  if (!demo) return null;
  return (
    <div className="relative" ref={box}>
      <Button aria-expanded={shown} onClick={() => setShown(!shown)}>Simulate workflow</Button>
      {shown && <div role="dialog" aria-label="Simulate workflow" className={PANEL}>
        <div className="flex items-start gap-3"><div className="mr-auto"><h2 className="font-semibold">Simulate workflow</h2><p className="text-soft">Step through a case with Arthur B. Each start is a new made-up example, and the steps are real records.</p></div><button type="button" aria-label="Close" className="min-h-6 px-1" onClick={() => setShown(false)}>✕</button></div>
        {on && window.location.hash !== `#/patients/${PATIENT}` && <p className="mt-2"><a className="text-plum-600 underline" href={`#/patients/${PATIENT}`} onClick={() => setShown(false)}>Go back to the one you started</a></p>}
        <ol className="mt-2 divide-y divide-line border-y border-line">{FLOW_IDS.map((f, i) => { const s = scenarios(f); return (
          <li key={f}><button type="button" disabled={!!busy} className="flex w-full gap-3 py-3 text-left hover:bg-plum-25" onClick={() => { setBusy(f); setProblem(null); start(f, s[0]![0]).then(() => { setBusy(null); setShown(false); }, (e: Error) => { setProblem(e.message); setBusy(null); }); }}>
            <span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full bg-plum-50 text-xs font-semibold text-plum-600">{i + 1}</span>
            <span><b className="block font-semibold text-plum-600">{FLOWS[f].label}</b><span className="block">{FLOWS[f].about}</span>
              <span className="block text-soft">{busy === f ? "Getting it ready…" : <>{FLOWS[f].after && "Follows Patient alert management, which is done for you. "}{s.length > 1 ? `${s.length} scenarios: ${s.map(([, l]) => l).join(", ")}.` : `${flowSteps(f, s[0]![0]).length} steps.`}</>}</span></span></button></li>); })}
          <li className="flex gap-3 py-3 text-soft"><span aria-hidden="true" className="flex size-6 shrink-0 items-center justify-center rounded-full border border-line text-xs">{FLOW_IDS.length + 1}</span><span><b className="block font-semibold">Neurorehab onboarding</b>Not built yet. It comes next.</span></li>
        </ol>
        {problem && <p role="alert" className="text-bad">! {problem}</p>}
      </div>}
    </div>
  );
}

/** The bar at the foot of Arthur's page: the time in the story, whose turn it is, what they do, Back and Next. */
export function WalkBar({ d, who }: { d: Page; who: string }) {
  const [on, setOn] = useState(saved), [busy, setBusy] = useState(false), [problem, setProblem] = useState<string | null>(null);
  const v = d.loop, shown = !!on && d.patientRef === PATIENT && !!v, stay = d.stay, seen = (v?.seen ?? 0) + (v?.rehab?.seen ?? 0) + (stay?.seen ?? 0);
  const onWard = !!stay && v?.phase === "CLOSED" && (v.rehab?.seen ?? 0) > 2;
  // The first step starts with the signal at the top of the page. After that the form is what matters.
  useEffect(() => { if (shown && seen > 1) (document.getElementById(onWard ? "ward-stay" : "next-step") ?? document.getElementById("next-step"))?.scrollIntoView({ block: "start" }); }, [shown, seen, onWard]);
  if (!shown || !v || !on) return null;
  const { flow, walk } = on, steps = flowSteps(flow, walk), last = steps.at(-1)!, step = stepOf(d, walk), i = step ? steps.indexOf(step.n) : -1;
  const closed = step ? step.n > last : v.phase === "CLOSED", holder = step && holderOf(d, step), mine = holder?.mine ?? false, more = nextFlow(flow, walk), t = walkTotals(v);
  const run = (f: () => Promise<unknown>) => { setBusy(true); setProblem(null); f().then(() => setBusy(false), (e: Error) => { setProblem(e.message); setBusy(false); }); };
  const leave = () => { sessionStorage.removeItem(KEY); setOn(null); };
  const next = async () => { if (!mine) return (await demoSignIn(holder!.demoUserId ?? NURSE))(); await play(flow, walk, step!.n + 1); };
  const carryOn = async () => { sessionStorage.setItem(KEY, `${more} ${walk}`); setOn(saved()); await play(more!, walk, last + 1); };
  const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
  const end = flow === "WARD" ? "Arthur is back on his pathway. The alert, the ward stay and the handover back are now stored records."
    : `${flow === "REHAB" ? "With the alert before it: " : ""}${count(t.steps, "step")}, ${count(t.people, "person", "people")}, ${count(t.handovers, "handover")}${flow === "ALERT" ? `, ${storyLength(walk)} in the story from the signal to the last step` : ""}. Everything above is now a stored record.`;
  return <>
    <div aria-hidden="true" className="h-56 md:h-36" />
    <section aria-label="Workflow simulation" className="fixed inset-x-2 bottom-2 z-20 mx-auto max-w-4xl rounded-lg border border-line bg-white p-4 text-sm shadow-lg md:left-60">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
        <div className="w-full md:w-36"><p className="text-xs text-soft">{FLOWS[flow].label}</p>{step && !closed && i >= 0 && <p className="text-xl font-semibold tabular-nums">{storyTime(walk, step.n)}</p>}</div>
        <div className="min-w-0 flex-1 basis-72" aria-live="polite">
          <p className="font-semibold">{closed ? flow === "ALERT" ? "Loop closed" : "Workflow complete" : mine ? who : `Waiting for ${holder?.name ?? "someone"}`}</p>
          <p>{closed ? end : step ? step.say : "You took a different route from this workflow. Carry on by hand, or start again."}</p>
          {problem && <p role="alert" className="text-bad">! {problem}</p>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {step && !closed && i >= 0 && <span className="text-soft tabular-nums">{i + 1} of {steps.length}</span>}
          {step && !closed && <Button disabled={busy || i < 1} onClick={() => run(() => start(flow, walk, i - 1))}>Back</Button>}
          {step && !closed && <Button kind="primary" disabled={busy} onClick={() => run(next)}>{busy ? "Working…" : mine ? "Next" : `Carry on as ${holder?.name ?? "them"}`}</Button>}
          {(closed || !step) && <Button disabled={busy} onClick={() => run(() => start(flow, walk))}>Start again</Button>}
          {closed && more && <Button kind="primary" disabled={busy} onClick={() => run(carryOn)}>{busy ? "Working…" : more === "WARD" ? "Next: ward episode" : "Next: rehab decision"}</Button>}
          <Button disabled={busy} onClick={leave}>{closed ? "Explore from here" : "Leave"}</Button>
        </div>
      </div>
      {i === 0 && scenarios(flow).length > 1 && <div role="group" aria-label="Scenario" className="mt-3 flex flex-wrap items-center gap-x-4 border-t border-line pt-2"><span className="text-soft">Scenario</span>{scenarios(flow).map(([w, label]) =>
        <button key={w} type="button" aria-pressed={w === walk} disabled={busy} onClick={() => w !== walk && run(() => start(flow, w))} className={`min-h-9 border-b-2 ${w === walk ? "border-plum-600 font-semibold text-plum-600" : "border-transparent hover:text-plum-600"}`}>{label}</button>)}</div>}
    </section>
  </>;
}
