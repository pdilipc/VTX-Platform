import { useState } from "react";
import { startRegistration } from "@simplewebauthn/browser";
import { ApiError, post, when, type Me } from "../api";
import { Button, Card, Loading, Note, Title, useGet } from "../ui";

export function SecurityKeys({ me }: { me: Me }) {
  return me.permissions.includes("key:issue-code") ? <IssueCode /> : <EnrolKey />;
}

function IssueCode() {
  const { data, error } = useGet<{ userId: string; name: string; registration: string }[]>("/security-keys/people");
  const [issued, setIssued] = useState<{ name: string; code: string; expiresInMinutes: number } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  if (!data) return <Loading error={error} />;
  return (
    <div className="max-w-2xl space-y-5">
      <Title sub="Check the person's identity first. Whoever holds the code can enrol the key that signs clinical rules.">Security key enrolment codes</Title>
      <Card className="space-y-2">{data.map((u) => (
        <div key={u.userId} className="flex flex-wrap items-center justify-between gap-3"><span>{u.name} ({u.registration})</span>
          <Button onClick={() => post<{ code: string; expiresInMinutes: number }>("/security-keys/codes", { userId: u.userId }).then((c) => setIssued({ ...c, name: u.name }), (e: Error) => setProblem(e.message))}>Issue code</Button></div>
      ))}</Card>
      {issued && <Note tone="ok">Code for {issued.name}: <code data-testid="code" className="font-bold">{issued.code}</code><p className="mt-1">Works once, for {issued.expiresInMinutes} minutes. It is not shown again.</p></Note>}
      {problem && <Note tone="bad">{problem}</Note>}
    </div>
  );
}

function EnrolKey() {
  const { data, error, reload } = useGet<{ credentialId: string; enrolledAt: string; syncedPasskey: boolean }[]>("/security-keys");
  const [code, setCode] = useState("");
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  if (!data) return <Loading error={error} />;
  const enrol = async () => {
    setMessage(null);
    try {
      const start = await post<{ challengeId: string; options: Parameters<typeof startRegistration>[0]["optionsJSON"] }>("/security-keys/enrol/begin", { code });
      const response = await startRegistration({ optionsJSON: start.options });
      await post("/security-keys/enrol/complete", { challengeId: start.challengeId, response });
      setMessage({ ok: true, text: "Your security key is enrolled. You can now sign releases." });
      setCode("");
      await reload();
    } catch (e) {
      setMessage({ ok: false, text: e instanceof ApiError ? e.message : "Enrolment was cancelled. Ask for a new code and try again." });
    }
  };
  return (
    <div className="max-w-2xl space-y-5">
      <Title sub="Signing a release needs a fingerprint, face, PIN or hardware key at that moment.">Security keys</Title>
      <Card>{data.length ? <ul className="space-y-1 text-sm">{data.map((k) => <li key={k.credentialId}>Key {k.credentialId.slice(0, 10)}… enrolled {when(k.enrolledAt)}{k.syncedPasskey && " (synced passkey)"}</li>)}</ul> : <p className="text-sm">You have no security key yet.</p>}</Card>
      <Card className="space-y-3">
        <label htmlFor="code" className="block text-sm font-semibold">One-time code from a platform admin</label>
        <input id="code" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} className="min-h-11 w-full rounded-lg border border-line px-3 text-sm" />
        <Button kind="primary" disabled={!code.trim()} onClick={enrol}>Enrol a key</Button>
      </Card>
      {message && <Note tone={message.ok ? "ok" : "bad"}>{message.text}</Note>}
    </div>
  );
}
