import { useEffect, useMemo, useState } from "react";
import { authoredProblems, bandsUsed, checkInFromReadings, definitionOf, useGraph as withGraph, type AuthoredPathway, type BandsUsed, type CellCheck, type Part, type RuleEngine } from "@vtx/mod-02-pathways";
import { canonicalSha256, normaliseJdmGraph, normalisedGraphHash, type JdmGraph } from "@vtx/rules-core";
import { when } from "../../api";
import { CheckInBuilder } from "../check-in";
import { ImportDialog } from "../files/ImportDialog";
import { loadCellCheck } from "../files/cell-check";
import { Workspace } from "../index";
import { Collects } from "./Collects";
import { FollowUps } from "./FollowUps";
import { ReviewState, Send } from "./Send";
import { Tests } from "./Tests";
import type { Store, Stored } from "./store";

const TABS: [Part, string][] = [["readings", "Pathway"], ["check-in", "Check-in"], ["rules", "Rules"], ["follow-up", "Follow-up (CIFU)"], ["tests", "Safety tests"]];
/** Unsaved work, kept while the page is open so that going back to the list does not lose it. */
const unsaved = new Map<string, { version: number; doc: AuthoredPathway }>();
/** The database reorders keys and the editor adds default fields. Neither is a change. */
const print = (p: AuthoredPathway) => canonicalSha256({ ...p, graph: normaliseJdmGraph(p.graph) });

export function AuthoredPage({ id, store, author, engine, file, onBack }: { id: string; store: Store; author: boolean; engine: RuleEngine | undefined; file?: File | undefined; onBack: () => void }) {
  const [stored, setStored] = useState<Stored>();
  const [error, setError] = useState<string>();
  useEffect(() => { store.get(id).then(setStored, (e: Error) => setError(e.message)); }, [id, store]);
  if (error) return <div className="pw-work"><p className="pw-error" role="alert">{error}</p></div>;
  if (!stored) return <p className="pw-pad">Loading the pathway…</p>;
  return <Editor stored={stored} setStored={setStored} store={store} author={author} engine={engine} file={file} onBack={onBack} />;
}

function Editor({ stored, setStored, store, author, engine, file, onBack }: { stored: Stored; setStored: (s: Stored) => void; store: Store; author: boolean; engine: RuleEngine | undefined; file?: File | undefined; onBack: () => void }) {
  const draft = unsaved.get(stored.id);
  const [doc, setDoc] = useState(draft?.version === stored.version ? draft.doc : stored.content);
  const [tab, setTab] = useState<Part>(file ? "rules" : "readings");
  const [upload, setUpload] = useState(file);
  /** Remounts the rule editor or the check-in when something outside them changed what they show. */
  const [round, setRound] = useState(0);
  const [used, setUsed] = useState<BandsUsed>({});
  const [check, setCheck] = useState<CellCheck>();
  const [message, setMessage] = useState<string>();
  const [busy, setBusy] = useState(false);
  const withCso = stored.review?.state === "WITH_CSO";
  const readOnly = !author || withCso;
  const definition = useMemo(() => definitionOf(stored.id, doc), [stored.id, doc]);
  const problems = useMemo(() => authoredProblems(stored.id, doc, used, check), [stored.id, doc, used, check]);
  const edited = useMemo(() => print(doc) !== print(stored.content), [doc, stored.content]);
  const graphKey = useMemo(() => normalisedGraphHash(doc.graph), [doc.graph]);
  useEffect(() => { void loadCellCheck().then((c) => setCheck(() => c)); }, []);
  useEffect(() => {
    if (!engine) return;
    let current = true;
    const t = setTimeout(() => bandsUsed(engine, doc.graph, definition.patients[0]!.input, definition).then((u) => { if (current) setUsed(u); }, () => { if (current) setUsed({}); }), 300);
    return () => { current = false; clearTimeout(t); };
  }, [engine, graphKey, doc.readings, doc.details]); // eslint-disable-line react-hooks/exhaustive-deps -- graphKey stands for the graph
  useEffect(() => {
    if (!edited) { unsaved.delete(stored.id); return; }
    unsaved.set(stored.id, { version: stored.version, doc });
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    addEventListener("beforeunload", warn);
    return () => removeEventListener("beforeunload", warn);
  }, [edited, doc, stored]);

  const save = async () => {
    setBusy(true); setMessage(undefined);
    try { setStored(await store.save(stored.id, doc, stored.version)); setMessage("Draft saved."); } catch (e) { setMessage(`Not saved. ${(e as Error).message}`); } finally { setBusy(false); }
  };
  const replaceRules = (g: JdmGraph) => { setDoc((d) => withGraph(d, g)); setRound((n) => n + 1); setMessage("Your file is in. Check the rules, then save the draft."); };
  const left = (p: Part) => problems.filter((x) => x.part === p).length;

  return (
    <div className="pw-work">
      <p className="pw-back"><button className="pw-link" onClick={onBack}>Back to pathways</button></p>
      <header className="pw-head">
        <div><h1>{doc.name}</h1><p>Draft {stored.version}, saved {stored.savedBy ? `by ${stored.savedBy.name}, ` : "in this browser, "}{when(stored.savedAt)}{edited && <b> · not saved</b>}</p></div>
        {!readOnly && <div className="pw-actions">
          {edited && <button onClick={() => { setDoc(stored.content); setRound((n) => n + 1); setMessage(undefined); }}>Undo all edits</button>}
          <button className="pw-primary" disabled={!edited || busy} onClick={save}>{busy ? "Saving…" : "Save draft"}</button>
        </div>}
      </header>
      <ReviewState review={stored.review} />
      {message && <p className="ci-message" role="status">{message}</p>}
      <nav className="pw-tabs pw-parts" aria-label="Parts of the pathway">
        {TABS.map(([k, l]) => <button key={k} aria-current={tab === k ? "page" : undefined} onClick={() => setTab(k)}>{l}{left(k) > 0 && <span className="pw-left">{left(k)}<span className="pw-sr"> to do</span></span>}</button>)}
      </nav>
      {tab !== "readings" && left(tab) > 0 && !(tab === "check-in" && doc.checkIn.steps.length) && (
        <details className="ci-problems"><summary>{left(tab) === 1 ? "1 thing" : `${left(tab)} things`} left to do here</summary><ul>{problems.filter((p) => p.part === tab).map((p) => <li key={p.message}>{p.message}</li>)}</ul></details>
      )}
      {tab === "readings" && <Collects doc={doc} onChange={(d) => { setDoc(d); }} readOnly={readOnly} problems={problems} names={TABS} onOpen={setTab} next={
        readOnly || problems.length || (stored.review?.state === "SIGNED" && stored.review.same && !edited) ? null
          : !store.submit ? <p className="pw-info">Sign in to the staff portal to send it to the Clinical Safety Officer.</p>
          : edited ? <p className="pw-info">Save the draft, then you can send it to the Clinical Safety Officer.</p>
          : <Send key={stored.version} first={!stored.review} onSend={async (f) => { setStored(await store.submit!(stored.id, stored.version, f)); setMessage(undefined); }} />} />}
      {tab === "check-in" && (doc.checkIn.steps.length || readOnly ? null : (
        <p className="pw-info">Add your own steps below{doc.readings.length > 0 && <>, or <button className="pw-inline" onClick={() => { setDoc({ ...doc, checkIn: checkInFromReadings(doc.readings) }); setRound((n) => n + 1); }}>start with one step for each reading</button></>}.</p>
      ))}
      {tab === "check-in" && <CheckInBuilder key={`c${round}`} engine={engine} own={{ pathway: definition, graph: doc.graph, checkIn: doc.checkIn, readOnly, onChange: (checkIn) => setDoc((d) => ({ ...d, checkIn })) }} />}
      {tab === "rules" && <Workspace key={`r${round}`} pathway={definition} engine={engine} start={doc.graph} label="" readOnly={readOnly} own={{ onGraph: (graph) => setDoc((d) => ({ ...d, graph })), onUpload: replaceRules }} />}
      {tab === "follow-up" && <FollowUps value={doc.followUps} readOnly={readOnly} onChange={(followUps) => setDoc({ ...doc, followUps })} />}
      {tab === "tests" && <Tests doc={doc} definition={definition} engine={engine} readOnly={readOnly} onChange={(tests) => setDoc({ ...doc, tests })} />}
      {upload && !readOnly && <ImportDialog file={upload} graph={doc.graph} fields={definition.fields} own onClose={() => setUpload(undefined)} onApply={(g) => { setUpload(undefined); replaceRules(g); }} />}
    </div>
  );
}
