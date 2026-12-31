import { useEffect, useState } from "react";
import { startAuthentication } from "@simplewebauthn/browser";
import type { LedgerVersion, ProductionRule, StreamItem } from "@vtx/governance";
import { ApiError, post, when, type Me } from "../api";
import { Button, Card, Chip, Loading, Note, Title, useGet, type Tone } from "../ui";

const POLL_MS = 3000;
const short = (hash: string) => `${hash.replace("sha256:", "").slice(0, 4)}…${hash.slice(-4)}`;
const time = new Intl.DateTimeFormat("en-GB", { timeStyle: "medium", timeZone: "UTC" });
const outcomeTone = (kind: string): Tone => /RED|URGENT/.test(kind) ? "bad" : /HOLD|AMBER/.test(kind) ? "warn" : "plain";

/** Calls reload every few seconds while the page is visible. */
function usePolling(reload: () => unknown) {
  useEffect(() => {
    const t = setInterval(() => { if (!document.hidden) void reload(); }, POLL_MS);
    return () => clearInterval(t);
  }, [reload]);
}

export function Production({ me }: { me: Me }) {
  const { data, error, reload } = useGet<{ demoRule: string | null; rules: ProductionRule[] }>("/runtime/production");
  const [picked, setPicked] = useState<string | null>(null);
  const [target, setTarget] = useState<string | null>(null);
  const pick = (ruleId: string) => { setPicked(ruleId); setTarget(null); };
  usePolling(reload);
  if (!data) return <Loading error={error} />;
  const rule = data.rules.find((r) => r.ruleId === picked) ?? data.rules.find((r) => r.live && !r.live.runProblem) ?? data.rules[0];
  if (!rule) return <Note tone="warn">No rule has been released yet.</Note>;
  const canSign = me.permissions.includes("rule:sign");
  const previous = canSign ? rule.versions.find((v) => v.canRollBackTo)?.semanticVersion : undefined; // newest first
  const runs = rule.live?.runProblem === null;
  return (
    <div className="space-y-5">
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <Title sub="A signed release or a rollback takes effect on the next patient evaluated.">Production rules, decisions and rollback</Title>
        <div className="flex flex-wrap items-center gap-3">
          <Chip tone={runs ? "ok" : "bad"}>{runs ? "Rule running, hash verified" : "Rule not running"}</Chip>
          {previous && <Button kind="danger" onClick={() => setTarget(previous)}>Emergency rollback to v{previous}</Button>}
        </div>
      </Card>
      {error && <Note tone="bad">This page is out of date. {error}</Note>}
      <div role="group" aria-label="Rule" className="flex flex-wrap gap-2">
        {data.rules.map((r) => (
          <Button key={r.ruleId} aria-pressed={r === rule} onClick={() => pick(r.ruleId)} className={`max-w-full py-2 text-left break-words ${r === rule ? "border-plum-600! bg-plum-50!" : ""}`}>
            {r.ruleId} <Chip tone={r.live?.runProblem === null ? "ok" : "bad"}>{r.live?.runProblem === null ? `Running v${r.live.semanticVersion}` : "Not running"}</Chip>
          </Button>
        ))}
      </div>
      <LiveBundle rule={rule} />
      <div className="grid grid-cols-1 items-start gap-5 min-[1200px]:grid-cols-[minmax(0,1fr)_22rem]">
        {me.permissions.includes("audit:read") ? <Stream demo={data.demoRule !== null} /> : <Note tone="plain">The decision stream is open to the Clinical Safety Officer and auditors.</Note>}
        <Ledger key={rule.ruleId} rule={rule} canSign={canSign} target={target} setTarget={setTarget} reload={reload} />
      </div>
    </div>
  );
}

function LiveBundle({ rule: { ruleId, live } }: { rule: ProductionRule }) {
  if (!live) return <Note tone="bad">{ruleId} has no live version. Clinicians must assess these patients themselves.</Note>;
  const runs = !live.runProblem;
  return (
    <section className={`rounded-xl border p-5 ${runs ? "border-ok/40 bg-ok-bg" : "border-bad/40 bg-bad-bg"}`}>
      <h2 className={`font-semibold break-words ${runs ? "text-ok" : "text-bad"}`}>{ruleId} v{live.semanticVersion} is {runs ? "running" : "signed but blocked from running"}</h2>
      {!runs && <p className="mt-1 text-sm">{live.runProblem} Clinicians must assess these patients themselves.</p>}
      <dl className="mt-4 grid grid-cols-1 gap-4 text-sm sm:grid-cols-2 min-[1200px]:grid-cols-4 [&_dt]:font-semibold [&_dd]:break-words">
        <div><dt>Signed by</dt><dd>{live.signedBy}<br />{when(live.signedAtUtc)}</dd></div>
        <div><dt>Git release</dt><dd>{live.gitReleaseTag}</dd></div>
        <div><dt>Safety cases passed</dt><dd>{live.tests ?? "None recorded"}</dd></div>
        <div><dt>SHA-256</dt><dd><code className="break-all text-xs">{live.jdmGraphSha256.replace("sha256:", "")}</code></dd></div>
      </dl>
    </section>
  );
}

function Stream({ demo }: { demo: boolean }) {
  const { data, error, reload } = useGet<{ items: StreamItem[]; unrecorded: number }>("/runtime/decisions");
  const [problem, setProblem] = useState<string | null>(null);
  usePolling(reload);
  const run = () => post("/runtime/demo").then(() => { setProblem(null); return reload(); }, (e: Error) => setProblem(e.message));
  return (
    <Card className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div><h2 className="font-semibold">Live decisions, written to the patient record</h2><p className="text-sm text-soft">All rules, newest first. Updates every {POLL_MS / 1000} seconds.</p></div>
        {demo && <Button onClick={run}>Run a made-up patient</Button>}
      </div>
      {(problem ?? error) && <Note tone="bad">{problem ?? error}</Note>}
      {!!data?.unrecorded && <Note tone="warn">{data.unrecorded} {data.unrecorded === 1 ? "decision is" : "decisions are"} waiting to reach the patient record. VTX sends them again every minute.</Note>}
      {data && !data.items.length && <p className="text-sm text-soft">No patient has been evaluated yet.</p>}
      {!!data?.items.length && (
        <div className="overflow-x-auto"><table className="w-full min-w-[640px] text-left text-sm">
          <thead className="text-xs text-soft"><tr>{["Time (UTC)", "Result", "Rule and row", "Patient", "Hash", "Record entry"].map((h) => <th key={h} className="p-2 font-medium">{h}</th>)}</tr></thead>
          <tbody>{data.items.map((i) => (
            <tr key={i.seq} className="border-t border-line align-top">
              <td className="p-2 whitespace-nowrap">{time.format(new Date(i.atUtc))}</td>
              <td className="p-2"><Chip tone={outcomeTone(i.kind)}>{i.outcome}</Chip></td>
              <td className="p-2">{i.ruleId} v{i.semanticVersion}<br /><span className="text-xs text-soft">{i.matched ?? "No row matched"}</span></td>
              <td className="p-2">{i.patientRef ?? <span className="text-soft">Hidden</span>}</td>
              <td className="p-2"><code className="text-xs whitespace-nowrap" title={i.jdmGraphSha256}>{short(i.jdmGraphSha256)}</code></td>
              <td className="p-2">{i.compositionUid ? <code className="text-xs break-all">{i.compositionUid}</code> : <Chip tone="warn">Waiting</Chip>}</td>
            </tr>
          ))}</tbody></table></div>
      )}
      {data?.items.some((i) => !i.patientRef) && <p className="text-xs text-soft">Patients are hidden unless you work for the organisation caring for them.</p>}
    </Card>
  );
}

type Begin = { challengeId: string; options: Parameters<typeof startAuthentication>[0]["optionsJSON"] };
type Done = { stopped: string; restored: string; durationMs: number };

function Ledger({ rule, canSign, target, setTarget, reload }: { rule: ProductionRule; canSign: boolean; target: string | null; setTarget: (v: string | null) => void; reload: () => Promise<void> }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const live = rule.live?.semanticVersion;

  const rollBack = async (version: string) => {
    setBusy(true); setProblem(null);
    const path = `/runtime/rules/${encodeURIComponent(rule.ruleId)}/rollback/${version}`;
    try {
      const start = await post<Begin>(`${path}/begin`, { reason });
      const assertion = await startAuthentication({ optionsJSON: start.options });
      setDone(await post<Done>(`${path}/complete`, { challengeId: start.challengeId, assertion }));
      setTarget(null); setReason("");
    } catch (e) {
      setProblem(e instanceof ApiError ? e.message : `The security key check was cancelled or timed out. v${live} is still live.`);
    } finally { setBusy(false); await reload(); }
  };
  const state = (v: LedgerVersion) => v.semanticVersion === live ? <Chip tone={v.runProblem ? "bad" : "ok"}>{v.runProblem ? "Blocked" : "Live"}</Chip> : <Chip>Superseded</Chip>;

  return (
    <Card className="space-y-4">
      <h2 className="font-semibold">Version history</h2>
      {done && <Note tone="ok">v{done.restored} is live again. v{done.stopped} was stopped in {(done.durationMs / 1000).toFixed(2)} seconds.</Note>}
      {problem && <Note tone="bad">{problem}{problem.startsWith("Enrol") && <> <a className="underline" href="#/keys">Enrol a key</a></>}</Note>}
      {live && !rule.versions.some((v) => v.canRollBackTo) && <p className="text-sm text-soft">There is no earlier version that is safe to go back to.</p>}
      <ul className="space-y-3">{rule.versions.map((v) => (
        <li key={v.semanticVersion} className="space-y-2 rounded-lg border border-line p-3 text-sm">
          <div className="flex flex-wrap items-center gap-2"><b>v{v.semanticVersion}</b>{state(v)}</div>
          <p className="text-xs text-soft">Signed by {v.signedBy}, {when(v.signedAtUtc)}. {v.tests ? `${v.tests} safety cases passed.` : ""} Hash <code>{short(v.jdmGraphSha256)}</code></p>
          {v.semanticVersion !== live && v.runProblem && <p className="text-xs text-bad">Cannot be restored. {v.runProblem}</p>}
          {canSign && v.canRollBackTo && target !== v.semanticVersion && <Button kind="danger" className="w-full" onClick={() => { setTarget(v.semanticVersion); setProblem(null); setDone(null); }}>Roll back to v{v.semanticVersion}</Button>}
          {canSign && v.canRollBackTo && target === v.semanticVersion && (
            <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); void rollBack(v.semanticVersion); }}>
              <label className="block font-medium" htmlFor="rollback-reason">Why is v{live} being stopped?</label>
              <textarea id="rollback-reason" autoFocus rows={3} value={reason} onChange={(e) => setReason(e.target.value)} className="w-full rounded-lg border border-line p-2" />
              <p className="text-xs text-soft">At least 15 characters. v{live} is kept, but it can only return as a new signed version.</p>
              <Button type="submit" kind="danger" className="w-full" disabled={busy || reason.trim().length < 15}>{busy ? "Waiting for your security key…" : "Confirm with security key"}</Button>
              <Button className="w-full" disabled={busy} onClick={() => setTarget(null)}>Cancel</Button>
            </form>
          )}
        </li>
      ))}</ul>
    </Card>
  );
}
