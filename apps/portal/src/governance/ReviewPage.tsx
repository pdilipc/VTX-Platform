import { lazy, Suspense, useState } from "react";
import { startAuthentication } from "@simplewebauthn/browser";
import type { Review, SignOffPayload } from "@vtx/governance";
import { ApiError, post, when } from "../api";
import { Button, Card, Chip, Loading, Note, Title, useGet } from "../ui";
import { plainly } from "@vtx/governance/hazards";
import { DiffView } from "./DiffView";
import { band, HazardLink } from "./HazardLink";

const STATUS_LABEL: Record<string, string> = { DRAFT: "Draft", VERIFIED: "Tests passed", PENDING_CSO_REVIEW: "Waiting for CSO", APPROVED_ACTIVE: "Signed, in use", SUPERSEDED: "Replaced" };
const PathwayParts = lazy(() => import("./PathwayParts"));
type Begin = { challengeId: string; payload: SignOffPayload; options: Parameters<typeof startAuthentication>[0]["optionsJSON"] };
type Done = { approval: { gitReleaseTag: string; signedAtUtc: string }; commit: string; pushed: boolean };

function summary(r: Review): string {
  const s = r.diff.summary;
  const parts = [`+${s.added} added`, `−${s.removed} removed`, `${s.changed} changed`, `${s.unchanged} unchanged`];
  if (s.moved) parts.push(`${s.moved} moved`);
  if (s.otherLogic) parts.push(`${s.otherLogic} other logic change${s.otherLogic > 1 ? "s" : ""}`);
  return parts.join(", ");
}

export function ReviewPage({ ruleId, version }: { ruleId: string; version: string }) {
  const path = `/governance/rules/${encodeURIComponent(ruleId)}/versions/${version}`;
  const { data: r, error, reload } = useGet<Review>(`${path}/review`);
  const [attestation, setAttestation] = useState("");
  const [notes, setNotes] = useState("");
  const [returning, setReturning] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  if (!r) return <Loading error={error} />;

  const act = async (fn: () => Promise<void>) => {
    setBusy(true); setProblem(null);
    try { await fn(); } catch (e) {
      setProblem(e instanceof ApiError ? e.message : "The security key check was cancelled or timed out. Nothing was released.");
    } finally { setBusy(false); }
  };
  const sign = () => act(async () => {
    const start = await post<Begin>(`${path}/sign-off/begin`, { attestation });
    const assertion = await startAuthentication({ optionsJSON: start.options });
    setDone(await post<Done>(`${path}/sign-off/complete`, { challengeId: start.challengeId, assertion }));
    await reload();
  });
  const sendBack = () => act(async () => { await post(`${path}/return`, { notes }); setReturning(false); setNotes(""); await reload(); });

  /** The hazard is the CSO's own next step, so it gets a form instead of a warning. */
  const blockers = r.blockers.filter((b) => !(b.code === "HAZARD_REQUIRED" && r.canLinkHazard));
  const waiting = r.status === "PENDING_CSO_REVIEW";
  const v = r.verification;
  const evidenceOk = v && !r.blockers.some((b) => b.code === "EVIDENCE_INCOMPLETE");
  const g = r.guardrail;
  const range = (x: typeof g.after) => x ? `SpO2 Red ${x.spo2RedMin}–${x.spo2RedMax}%, RR Amber ${x.rrAmberMin}–${x.rrAmberMax} bpm` : "none";

  return (
    <div className="space-y-5">
      <a href="#/reviews" className="block text-sm text-plum-600 underline underline-offset-2">Back to the review queue</a>
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <Title sub={r.live ? `${r.csoApproval ? `v${r.live.semanticVersion}, which it replaced,` : `Live v${r.live.semanticVersion}`} compared with ${r.csoApproval ? "" : "candidate "}v${r.semanticVersion}` : `v${r.semanticVersion}, with no live version to compare`}>{typeof r.pathwayContent?.name === "string" ? r.pathwayContent.name : r.ruleId}</Title>
        <div className="flex flex-wrap gap-2"><Chip tone={r.status === "APPROVED_ACTIVE" ? "ok" : "warn"}>{STATUS_LABEL[r.status] ?? r.status}</Chip><Chip wrap>{summary(r)}</Chip></div>
      </Card>
      <div className="grid grid-cols-1 items-start gap-5 min-[1200px]:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="space-y-4">
          {r.diff.identical && r.live && <Note tone="warn">{r.pathwayContent ? "The rules are the same as the live version. What changed is marked further down." : "The clinical logic is identical to the live version."}</Note>}
          {g.changed && <Note tone="warn"><b>Guardrail envelope changed:</b> {range(g.before)} → {range(g.after)}</Note>}
          {r.pathwayContent && <h2 className="font-semibold">Rules</h2>}
          <DiffView diff={r.diff} />
          {r.pathwayContent && <Suspense fallback={null}><h2 className="font-semibold">The rest of the pathway</h2><PathwayParts now={r.pathwayContent} live={r.livePathwayContent} /></Suspense>}
        </div>
        <Card className="space-y-4 min-[1200px]:sticky min-[1200px]:top-5 min-[1200px]:max-h-[calc(100vh-2.5rem)] min-[1200px]:overflow-y-auto">
          <h2 className="font-semibold">Safety evidence and sign-off</h2>
          <dl className="grid grid-cols-[6rem_1fr] gap-y-2 text-sm [&>dt]:text-soft">
            <dt>Author</dt><dd>{r.authoredBy.name} ({r.authoredBy.registration})</dd>
            <dt>Change</dt><dd>{r.changeSummary}</dd>
            <dt>Safety suite</dt><dd>{v ? <Chip tone={evidenceOk ? "ok" : "bad"}>{v.passedCases}/{v.totalCases} passed</Chip> : <Chip tone="bad">No evidence</Chip>}</dd>
            <dt>Danger it controls</dt><dd>{r.hazard ? <>{plainly(r.hazard)}<p className="mt-1 text-xs text-soft">{r.hazard.id} <Chip tone={band[r.hazard.residual.band]!}>Remaining risk {r.hazard.residual.band} ({r.hazard.residual.score})</Chip></p></> : <Chip tone="bad">Not chosen yet</Chip>}</dd>
            {r.safetyRationale && <><dt className="col-span-2">What could go wrong, and how it is prevented</dt><dd className="col-span-2 -mt-1">{r.safetyRationale}</dd></>}
          </dl>
          {r.canLinkHazard && !returning && <HazardLink key={r.hazard?.id} path={path} linked={r.hazard} suggested={r.previousHazardId} onDone={reload} />}
          <div><p className="text-sm font-semibold">Canonical SHA-256 {waiting && "to sign"}</p>
            <code className="mt-1 block break-all rounded-lg bg-plum-900 p-3 text-xs text-white">{r.jdmGraphSha256}</code>
            {r.pathwaySha256 && <><p className="mt-2 text-xs text-soft">The line above covers the rules. This one covers the rest of the pathway. Your key signs both.</p><code className="mt-1 block break-all rounded-lg bg-plum-900 p-3 text-xs text-white">{r.pathwaySha256}</code></>}</div>

          {r.csoApproval && <Note tone="ok"><b>Signed by {r.csoApproval.signedBy}</b> ({r.csoApproval.registration}), {when(r.csoApproval.signedAtUtc)}<p className="mt-1">{r.csoApproval.attestation}</p><p className="mt-1 break-all text-xs">{r.csoApproval.gitReleaseTag}</p></Note>}
          {done && !done.pushed && <Note tone="warn">Released here, but the Git server did not accept the tag. Ask a platform admin to push it.</Note>}
          {r.feedback.map((f, i) => <Note key={i} tone="warn"><b>Returned by {f.returnedBy.name}</b>, {when(f.returnedAt)}<p className="mt-1">{f.notes}</p></Note>)}

          {!r.csoApproval && blockers.length > 0 && <Note tone="bad"><b>This cannot be signed</b><ul className="mt-1 list-disc pl-5">{blockers.map((b) => <li key={b.code}>{b.message}</li>)}</ul></Note>}
          {waiting && r.blockers.length === 0 && !returning && (
            <div><label htmlFor="attest" className="text-sm font-semibold">What did you check, and why is this safe to use? (required)</label>
              <textarea id="attest" rows={4} value={attestation} onChange={(e) => setAttestation(e.target.value)} className="mt-1 w-full rounded-lg border border-line p-3 text-sm" />
              <p className="text-xs text-soft">Write a sentence or more. Your security key signs it together with the pathway, hazard and test results. The one-time code from the admin does not go here.</p></div>
          )}
          {returning && (
            <div><label htmlFor="notes" className="text-sm font-semibold">What should the author change? (required)</label>
              <textarea id="notes" rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} className="mt-1 w-full rounded-lg border border-line p-3 text-sm" /></div>
          )}
          {problem && <Note tone="bad">{problem}{problem.startsWith("Enrol") && <> <a className="underline" href="#/keys">Enrol a key</a></>}</Note>}
          {waiting && (
            <div className="flex flex-wrap gap-2">
              {returning
                ? <><Button kind="danger" disabled={busy || notes.trim().length < 15} onClick={sendBack}>Return to draft</Button><Button onClick={() => setReturning(false)}>Cancel</Button></>
                : <>{r.blockers.length === 0 && <Button kind="primary" disabled={busy || (attestation.trim().length < 15 || attestation.trim().split(/\s+/).length < 4)} onClick={sign}>{busy ? "Waiting for your key…" : "Sign and release"}</Button>}
                  <Button kind="danger" disabled={busy} onClick={() => setReturning(true)}>Return to draft</Button></>}
            </div>
          )}
        </Card>
      </div>
    </div>
  );
}
