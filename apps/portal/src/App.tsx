import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import type { Permission } from "@vtx/governance";
import { PATHWAY_IDS, type PathwayKey } from "@vtx/mod-01-mdt/roles";
import { get, post, SIGNED_IN, type Me } from "./api";
import logo from "./assets/verada-logo.png";
import { Button, Card, Note, Title } from "./ui";
import { SwitchRole } from "./signin/SwitchRole";
import { SignIn } from "./signin/SignIn";
import { ReviewQueue } from "./governance/ReviewQueue";
import { ReviewPage } from "./governance/ReviewPage";
import { SecurityKeys } from "./governance/SecurityKeys";
import { AuditLog } from "./governance/Records";
import { Production } from "./governance/Production";
import { Queues } from "./mdt/Queues";
import { Alerts } from "./mdt/Alerts";
import { Connections, Devices, People } from "./mdt/Admin";
import { Week } from "./mdt/Week";
import { Wards } from "./mdt/Wards";
import { Protocols } from "./mdt/Protocols";
import { Reports } from "./mdt/Reports";
import { Meetings } from "./mdt/Meetings";
import { MdtList } from "./mdt/MdtList";
import { Plans } from "./mdt/Plans";
import { Team } from "./mdt/Team";
import { Services } from "./mdt/Caseload";
import { Patients } from "./mdt/Patients";
import { PatientPage } from "./mdt/PatientPage";
import { WalkMenu } from "./mdt/Walkthrough";
import { Today } from "./mdt/Today";

const Pathways = lazy(() => import("./pathways").then((m) => ({ default: m.Pathways })));
const Hazards = lazy(() => import("./governance/Hazards").then((m) => ({ default: m.Hazards })));
const pathways = (me: Me) => !me.readsPathways ? <PathwaysElsewhere me={me} /> : <Suspense fallback={<p className="p-6 text-sm text-soft">Loading the rule editor…</p>}><Pathways me={me} /></Suspense>;

/** An empty list here looked like lost work, so somebody outside Verada is told plainly. */
const PathwaysElsewhere = ({ me }: { me: Me }) => (
  <div className="max-w-2xl space-y-4 p-4 md:p-6">
    <Title>Pathways</Title>
    <Card className="space-y-2">
      <p className="font-semibold">You cannot see pathways as {me.jobTitle}.</p>
      <p>Nothing has been deleted. Your organisation does not have access to them.</p>
    </Card>
  </div>
);

interface Route {
  path: string; label: string; permission: Permission; element: ReactNode; fullWidth?: boolean;
  /** Menu group. Left out: "Care team". */
  section?: string;
}

/** #/patients is the overview, #/patients/list/all everyone, and #/patients/pathway/<key> one pathway. */
const patientsView = (hash: string): PathwayKey | "overview" | "all" => { const k = /^\/patients\/pathway\/([^/]+)$/.exec(hash)?.[1]; return PATHWAY_IDS.find((x) => x === k) ?? (hash === "/patients/list/all" ? "all" : "overview"); };

/** Add a module's screen here. It opens at #<path> and shows in the menu to people with the permission. */
const routes = (me: Me, hash: string): Route[] => [
  { path: "/today", label: "Today", permission: "task:own", element: <Today me={me} /> },
  { path: "/week", label: "My week", permission: "task:own", element: <Week /> },
  { path: "/alerts", label: "Alerts", permission: "task:work", element: <Alerts filter={hash.split("/")[2] ?? ""} /> },
  { path: "/patients", label: "Patients", permission: "task:work", element: <Patients view={patientsView(hash)} /> },
  { path: "/wards", label: "Monitoring wards", permission: "task:work", element: <Wards rest={hash.split("/").slice(2).join("/")} /> },
  { path: "/services", label: "Services", permission: "task:work", element: <Services service={hash.endsWith("/mental-health") ? "mental-health" : "medicines"} /> },
  { path: "/queue", label: "My queue", permission: "task:work", element: <Queues me={me} /> },
  { path: "/meetings", label: "MDT meetings", permission: "task:work", element: <Meetings rest={hash.split("/").slice(2).join("/")} /> },
  { path: "/mdt", label: "Sleep MDT", permission: "task:work", element: <MdtList me={me} /> },
  { path: "/plans", label: "Escalation plans", permission: "directory:read", element: <Plans me={me} /> },
  { path: "/team", label: "Team directory", permission: "directory:read", element: <Team me={me} /> },
  // The safety officer reads both as well. Visiting staff read the protocols they work to.
  { path: "/reports", label: "Reports", permission: me.permissions.includes("rule:review") ? "rule:review" : "task:work", element: <Reports />, section: "Help and reports" },
  { path: "/protocols", label: "Protocols", permission: me.permissions.includes("rule:review") ? "rule:review" : "task:own", element: <Protocols id={hash.split("/")[2] ?? ""} />, section: "Help and reports" },
  { path: "/reviews", label: "CSO review queue", permission: "rule:review", element: <ReviewQueue />, section: "Clinical governance" },
  { path: "/hazards", label: "Hazards", permission: "rule:review", element: <Suspense fallback={null}><Hazards /></Suspense>, section: "Clinical governance" },
  { path: "/pathways", label: "Pathways", permission: "rule:read", element: pathways(me), fullWidth: true, section: "Clinical governance" },
  { path: "/production", label: "Production rules", permission: "rule:read", element: <Production me={me} />, section: "Clinical governance" },
  { path: "/keys", label: me.permissions.includes("key:issue-code") ? "Enrolment codes" : "Security keys", permission: me.permissions.includes("key:issue-code") ? "key:issue-code" : "key:enrol", element: <SecurityKeys me={me} />, section: "Clinical governance" },
  { path: "/audit", label: "Audit ledger", permission: "audit:read", element: <AuditLog />, section: "Clinical governance" },
  { path: "/people", label: "People and access", permission: "admin:manage", element: <People screensOf={(a) => routes({ ...me, permissions: a.permissions }, "").filter((r) => a.permissions.includes(r.permission) && (r.path !== "/pathways" || a.readsPathways)).map((r) => r.label)} />, section: "Administration" },
  { path: "/devices", label: "Devices", permission: "admin:manage", element: <Devices />, section: "Administration" },
  { path: "/connections", label: "Connections", permission: me.permissions.includes("admin:manage") ? "admin:manage" : "rule:sign", element: <Connections />, section: "Administration" },
];

const initials = (name: string) => { const w = name.replace(/^(Dr|Mr|Mrs|Ms|Miss|Prof) /, "").split(" "); return (w[0]![0]! + (w.length > 1 ? w.at(-1)![0]! : "")).toUpperCase(); };

function useHash() {
  const read = () => window.location.hash.slice(1);
  const [hash, set] = useState(read);
  useEffect(() => { const f = () => set(read()); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);
  return hash;
}

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const hash = useHash();
  useEffect(() => { get<Me>("/auth/me").then(setMe, () => setMe(null)); }, []);
  const [turn, setTurn] = useState(0);
  useEffect(() => { const f = (e: Event) => { setMe((e as CustomEvent<Me>).detail); setTurn((n) => n + 1); window.scrollTo(0, 0); }; window.addEventListener(SIGNED_IN, f); return () => window.removeEventListener(SIGNED_IN, f); }, []);
  const canReview = me?.permissions.includes("rule:review") ?? false;
  const [waiting, setWaiting] = useState(0);
  useEffect(() => {
    if (canReview) get<{ status: string }[]>("/governance/reviews").then((q) => setWaiting(q.filter((r) => r.status === "PENDING_CSO_REVIEW").length), () => setWaiting(0));
  }, [canReview, hash]);
  if (me === undefined) return null;
  if (me === null) return <SignIn onDone={setMe} />;

  const menu = routes(me, hash).filter((r) => me.permissions.includes(r.permission));
  const patient = me.permissions.includes("task:own") ? /^\/patients\/([^/]+)$/.exec(hash)?.[1] : undefined;
  const review = /^\/reviews\/([^/]+)\/([^/]+)$/.exec(hash);
  const current = menu.find((r) => hash.startsWith(r.path)) ?? menu[0];
  const signOut = () => post("/auth/sign-out").finally(() => { window.location.hash = ""; setMe(null); });

  const sections = [...new Set(menu.map((r) => r.section ?? "Care team"))];

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <nav aria-label="Main" className="shrink-0 border-b border-line bg-white md:sticky md:top-0 md:h-screen md:flex md:w-56 md:flex-col md:overflow-y-auto md:border-r md:border-b-0">
        <p className="px-5 pt-5 pb-2"><img src={logo} alt="Verada" className="h-12 md:h-24" /></p>
        <div className="flex flex-wrap gap-x-4 p-3 md:block md:space-y-6">
          {sections.map((s) => (
            <div key={s}>
              <p className="px-3 pb-1 text-xs text-soft">{s}</p>
              <ul className="flex flex-wrap gap-1 md:block md:space-y-0.5">
                {menu.filter((r) => (r.section ?? "Care team") === s).map((r) => (
                  <li key={r.path}><a href={`#${r.path}`} aria-current={r === current ? "page" : undefined}
                    className={`flex min-h-11 items-center gap-2 rounded-md px-3 text-[15px] ${r === current ? "bg-plum-50 font-semibold text-plum-600" : "hover:bg-plum-25"}`}>
                    {r.label}
                    {r.path === "/reviews" && waiting > 0 && <span className="ml-auto rounded-full bg-plum-600 px-2 text-xs leading-5 font-semibold text-white">{waiting}<span className="sr-only"> waiting</span></span>}
                  </a></li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="mt-auto hidden items-center gap-3 border-t border-line p-4 md:flex">
          <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-plum-50 text-sm font-semibold text-plum-600">{initials(me.name)}</span>
          <p className="min-w-0 text-xs text-soft"><b className="block text-sm font-semibold text-ink">{me.name}</b>{me.jobTitle}<br />{me.registration}</p>
        </div>
      </nav>
      <div className="min-w-0 flex-1">
        <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line px-4 py-2 text-sm md:px-6">
          <span className="mr-auto text-soft">Test version with made-up patients. Not for clinical use.</span>
          <span><b className="font-semibold">{me.name}</b>, {me.jobTitle}</span>
          <SwitchRole key={`role ${turn}`} me={me} />
          <WalkMenu key={turn} />
          <Button onClick={signOut}>Sign out</Button>
        </header>
        <main className={current?.fullWidth ? "" : "p-4 md:p-6"}>
          {patient ? <PatientPage key={`${hash} ${turn}`} patientRef={decodeURIComponent(patient)} me={me} /> : review && menu.some((r) => r.path === "/reviews")
            ? <ReviewPage key={hash} ruleId={decodeURIComponent(review[1]!)} version={decodeURIComponent(review[2]!)} />
            : current?.element ?? <Note tone="warn">Your role has no screens in this portal yet.</Note>}
        </main>
      </div>
    </div>
  );
}
