/** Staff sign-in. The demo accounts stand in until Verada single sign-on or NHS Care Identity is connected. */
import { useState, type FormEvent } from "react";
import { post, type Me } from "../api";
import logo from "../assets/verada-logo.png";
import { Button, Card, Note, useGet } from "../ui";
import { DEMO_ROLES, GROUPS, STATE_LABEL, type DemoRole, type Group } from "./roles";

const field = "mt-1 block min-h-11 w-full rounded-lg border border-line bg-white px-3 text-[15px] text-ink";
const GROUP_IDS = Object.keys(GROUPS) as Group[];

const matches = (r: DemoRole, text: string) => [r.role, r.name, r.email, r.about].join(" ").toLowerCase().includes(text.trim().toLowerCase());

export function SignIn({ onDone }: { onDone: (m: Me) => void }) {
  const { data: staff, error } = useGet<Me[]>("/auth/dev-staff");
  const [email, setEmail] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [text, setText] = useState("");
  const [group, setGroup] = useState<Group | "all">("all");

  const canSignIn = (r: DemoRole) => r.state === "READY" && !!staff?.some((s) => s.userId === r.userId);
  const typed = DEMO_ROLES.find((r) => r.email === email.trim().toLowerCase());
  const shown = DEMO_ROLES.filter((r) => (group === "all" || r.group === group) && matches(r, text));
  const others = staff?.filter((s) => !DEMO_ROLES.some((r) => r.userId === s.userId)) ?? [];

  const signIn = (userId: string) => {
    setBusy(true); setProblem(null);
    post<Me>("/auth/dev-sign-in", { userId }).then(onDone, (e: Error) => { setProblem(e.message); setBusy(false); });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!typed) return setProblem(email.trim() ? "There is no demo account with that email. Choose a role from the list." : "Choose a role from the list, or enter a demo email.");
    if (!typed.userId || !canSignIn(typed)) return setProblem(`${typed.role} cannot sign in here. ${typed.state === "READY" ? "This account is not available." : `${STATE_LABEL[typed.state]}.`}`);
    signIn(typed.userId);
  };

  return (
    <main className="mx-auto grid max-w-6xl items-start gap-6 p-4 md:grid-cols-[22rem_1fr] md:p-8">
      <div className="space-y-4 md:sticky md:top-8">
        <img src={logo} alt="Verada" className="h-24" />
        <Card>
          <h1 className="text-2xl font-semibold text-plum-900">Sign in</h1>
          <p className="mt-1 text-sm text-soft">VTX Clinical Coordination, Verada Clinics</p>
          <form onSubmit={submit} className="mt-5 space-y-4" noValidate>
            <label className="block text-sm font-semibold">Email
              <input type="email" autoComplete="off" value={email} onChange={(e) => { setEmail(e.target.value); setProblem(null); }} className={`${field} font-normal`} />
            </label>
            <label className="block text-sm font-semibold">Password
              <input type="password" readOnly value={typed ? "demo-only" : ""} aria-describedby="password-note" className={`${field} font-normal`} />
            </label>
            <p id="password-note" className="text-xs text-soft">Filled in for you. Demo accounts have no real password.</p>
            {(problem ?? error) && <Note tone="bad">{problem ?? error}</Note>}
            <Button id="sign-in" type="submit" kind="primary" className="w-full" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</Button>
            <Button className="w-full" disabled>NHS Care Identity, not connected yet</Button>
          </form>
        </Card>
        <div className="px-1 text-sm text-soft">
          <p className="font-semibold text-ink">In the live service</p>
          <ul className="mt-1 list-disc space-y-1 pl-5">
            <li>Staff sign in with NHS Care Identity, or their organisation's sign-in with a second check.</li>
            <li>The staff directory sets each person's role. Nobody picks their own.</li>
            <li>Sessions time out, and every sign-in is recorded.</li>
          </ul>
        </div>
      </div>

      <Card>
        <h2 className="text-lg font-semibold text-plum-900">Choose a demo role</h2>
        <p className="mt-1 text-sm text-soft">This fills in the sign-in form. Made-up people and patients, not for clinical use.</p>
        <input type="search" aria-label="Find a role" placeholder="Find a role, name or responsibility" value={text} onChange={(e) => setText(e.target.value)} className={`${field} mt-4`} />
        <div role="group" aria-label="Show" className="mt-2 flex flex-wrap gap-x-5">
          {(["all", ...GROUP_IDS] as const).map((g) => (
            <button key={g} type="button" aria-pressed={group === g} onClick={() => setGroup(g)}
              className={`min-h-11 border-b-2 text-sm ${group === g ? "border-plum-600 font-semibold text-plum-600" : "border-transparent hover:text-plum-600"}`}>
              {g === "all" ? "All" : GROUPS[g]} ({DEMO_ROLES.filter((r) => g === "all" || r.group === g).length})
            </button>
          ))}
        </div>

        {GROUP_IDS.filter((g) => shown.some((r) => r.group === g)).map((g) => (
          <section key={g} aria-label={GROUPS[g]} className="mt-5">
            <h3 className="text-sm text-soft">{GROUPS[g]}</h3>
            <ul className="mt-1 divide-y divide-line border-y border-line">
              {shown.filter((r) => r.group === g).map((r) => {
                const chosen = typed === r;
                const words = (
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px]"><b className="font-semibold">{r.role}</b>{r.name && <span className="text-soft"> {r.name}</span>}</span>
                    <span className="block text-sm text-soft">{r.about}</span>
                  </span>
                );
                return (
                  <li key={r.role}>
                    {canSignIn(r)
                      ? <button type="button" aria-pressed={chosen} onClick={() => { setEmail(r.email!); setProblem(null); document.getElementById("sign-in")?.focus(); }}
                          className={`flex min-h-14 w-full items-center gap-4 border-l-2 px-3 py-2 text-left hover:bg-plum-25 ${chosen ? "border-plum-600" : "border-transparent"}`}>
                          {words}<span className="shrink-0 text-sm font-semibold text-plum-600">{chosen ? "✓ Chosen" : "Choose"}</span>
                        </button>
                      : <div className="flex min-h-14 items-center gap-4 border-l-2 border-transparent px-3 py-2">
                          {words}<span className="max-w-28 shrink-0 text-right text-sm text-soft sm:max-w-none">{r.state === "READY" ? (staff ? "Not available" : "") : STATE_LABEL[r.state]}</span>
                        </div>}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
        {!shown.length && <p className="mt-5 text-sm text-soft">No role matches that. Try another word, or choose All.</p>}

        {others.length > 0 && (
          <details className="mt-5">
            <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-plum-600">Older test accounts ({others.length})</summary>
            <p className="pb-2 text-sm text-soft">Kept for testing. The roles above open the same patients and pathways.</p>
            <ul className="divide-y divide-line border-y border-line">
              {others.map((s) => (
                <li key={s.userId} className="flex items-center gap-4 px-3 py-1">
                  <span className="min-w-0 flex-1 text-sm"><b className="font-semibold">{s.name}</b> <span className="text-soft">{s.jobTitle}</span></span>
                  <Button disabled={busy} onClick={() => signIn(s.userId)} aria-label={`Sign in as ${s.name}`}>Sign in</Button>
                </li>
              ))}
            </ul>
          </details>
        )}
      </Card>
    </main>
  );
}
