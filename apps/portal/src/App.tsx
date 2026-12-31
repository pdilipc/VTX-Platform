import { lazy, Suspense, useEffect, useState, type ReactNode } from "react";
import type { Permission } from "@vtx/governance";
import { get, post, type Me } from "./api";
import { Button, Card, Note, Title, useGet } from "./ui";
import { ReviewQueue } from "./governance/ReviewQueue";
import { ReviewPage } from "./governance/ReviewPage";
import { SecurityKeys } from "./governance/SecurityKeys";
import { AuditLog, ReleasedRules } from "./governance/Records";
import { Queues } from "./mdt/Queues";
import { Team } from "./mdt/Team";

const Pathways = lazy(() => import("./pathways").then((m) => ({ default: m.Pathways })));
const pathways = <Suspense fallback={<p className="p-6 text-sm text-soft">Loading the rule editor…</p>}><Pathways /></Suspense>;

interface Route { path: string; label: string; permission: Permission; element: ReactNode; fullWidth?: boolean }

/** Add a module's screen here. It opens at #<path> and shows in the menu to people with the permission. */
const routes = (me: Me): Route[] => [
  { path: "/queue", label: "My queue", permission: "task:work", element: <Queues me={me} /> },
  { path: "/team", label: "Team directory", permission: "directory:read", element: <Team me={me} /> },
  { path: "/reviews", label: "CSO review queue", permission: "rule:review", element: <ReviewQueue /> },
  { path: "/pathways", label: "Pathway configurator", permission: "rule:read", element: pathways, fullWidth: true },
  { path: "/released", label: "Live rules", permission: "rule:read", element: <ReleasedRules /> },
  { path: "/keys", label: me.permissions.includes("key:issue-code") ? "Enrolment codes" : "Security keys", permission: me.permissions.includes("key:issue-code") ? "key:issue-code" : "key:enrol", element: <SecurityKeys me={me} /> },
  { path: "/audit", label: "Audit log", permission: "audit:read", element: <AuditLog /> },
];

function useHash() {
  const read = () => window.location.hash.slice(1);
  const [hash, set] = useState(read);
  useEffect(() => { const f = () => set(read()); window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); }, []);
  return hash;
}

function SignIn({ onDone }: { onDone: (m: Me) => void }) {
  const { data, error } = useGet<Me[]>("/auth/dev-staff");
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <main className="mx-auto max-w-xl space-y-4 p-6">
      <Title sub="Development sign-in with synthetic staff. Verada staff SSO replaces this screen.">VTX staff portal</Title>
      {(problem ?? error) && <Note tone="bad">{problem ?? error}</Note>}
      <Card className="space-y-2">
        {data?.map((u) => (
          <Button key={u.userId} className="flex w-full items-center justify-between gap-3 py-2 text-left"
            onClick={() => post<Me>("/auth/dev-sign-in", { userId: u.userId }).then(onDone, (e: Error) => setProblem(e.message))}>
            <span>{u.name}</span><span className="text-xs font-normal text-soft">{u.jobTitle} · {u.registration}</span>
          </Button>
        ))}
        <p className="pt-2 text-sm"><a className="text-plum-600 underline underline-offset-2" href="#/pathways">Open the pathway configurator without signing in</a></p>
      </Card>
    </main>
  );
}

export function App() {
  const [me, setMe] = useState<Me | null | undefined>(undefined);
  const hash = useHash();
  useEffect(() => { get<Me>("/auth/me").then(setMe, () => setMe(null)); }, []);
  if (me === undefined) return null;
  // The configurator runs in the browser on made-up patients, so it also opens without signing in or an API.
  if (me === null && hash.startsWith("/pathways")) return pathways;
  if (me === null) return <SignIn onDone={setMe} />;

  const menu = routes(me).filter((r) => me.permissions.includes(r.permission));
  const review = /^\/reviews\/([^/]+)\/([^/]+)$/.exec(hash);
  const current = menu.find((r) => hash.startsWith(r.path)) ?? menu[0];
  const signOut = () => post("/auth/sign-out").finally(() => { window.location.hash = ""; setMe(null); });

  return (
    <div className="flex min-h-screen flex-col md:flex-row">
      <nav aria-label="Main" className="shrink-0 bg-plum-900 p-4 text-white md:w-60">
        <p className="px-3 text-sm font-semibold tracking-wide">VERADA HEALTH<br /><span className="font-normal text-plum-300">VTX</span></p>
        <ul className="mt-4 flex flex-wrap gap-1 md:block md:space-y-1">
          {menu.map((r) => (
            <li key={r.path}><a href={`#${r.path}`} aria-current={r === current ? "page" : undefined}
              className={`block rounded-lg px-3 py-2.5 text-sm ${r === current ? "bg-white/15 font-semibold" : "text-white/85 hover:bg-white/10"}`}>{r.label}</a></li>
          ))}
        </ul>
      </nav>
      <div className="min-w-0 flex-1">
        <header className="flex flex-wrap items-center justify-end gap-3 border-b border-line bg-white px-6 py-3 text-sm">
          <span className="mr-auto text-xs text-soft">Development build · synthetic data · not for clinical use</span>
          <span><b>{me.name}</b> · {me.jobTitle} ({me.registration})</span>
          <Button onClick={signOut}>Sign out</Button>
        </header>
        <main className={current?.fullWidth ? "" : "mx-auto max-w-[1700px] p-4 md:p-6"}>
          {review && menu.some((r) => r.path === "/reviews")
            ? <ReviewPage key={hash} ruleId={decodeURIComponent(review[1]!)} version={decodeURIComponent(review[2]!)} />
            : current?.element ?? <Note tone="warn">Your role has no screens in this portal yet.</Note>}
        </main>
      </div>
    </div>
  );
}
