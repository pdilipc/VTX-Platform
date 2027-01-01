import { useEffect, useRef, useState, type FormEvent } from "react";
import { copyVirtualWard, newPathway, READINGS, type AuthoredPathway } from "@vtx/mod-02-pathways";
import { when } from "../../api";
import { rules } from "../rules";
import { statusOf } from "./Send";
import type { Store, Stored } from "./store";

/** Pathways clinicians are writing. Empty until someone presses "New pathway". */
export function OwnPathways({ store, author, onOpen }: { store: Store; author: boolean; onOpen: (id: string, file?: File) => void }) {
  const [list, setList] = useState<Stored[]>();
  const [error, setError] = useState<string>();
  const [adding, setAdding] = useState(false);
  useEffect(() => { store.list().then(setList, (e: Error) => setError(e.message)); }, [store]);
  return (
    <section className="pw-own" aria-label="Pathways being written">
      <header className="pw-head">
        <div><h1>Pathways</h1><p>Written by your clinicians, then checked and signed by the Clinical Safety Officer.</p></div>
        {author && <button className="pw-primary" onClick={() => setAdding(true)}>New pathway</button>}
      </header>
      {error && <p className="pw-error" role="alert">{error}</p>}
      {list && !list.length && <p className="pw-empty">No pathways yet.{author ? " Press New pathway to write the first one." : ""}</p>}
      {!!list?.length && (
        <div className="pw-scroll"><table>
          <thead><tr><th>Pathway</th><th>Status</th><th>Last saved</th><th><span className="pw-sr">Action</span></th></tr></thead>
          <tbody>{list.map((p) => (
            <tr key={p.id}>
              <td><b>{p.content.name}</b><small>{p.content.purpose}</small></td>
              <td className="pw-nowrap"><span className="pw-status" data-status={statusOf(p).state}>{statusOf(p).label}</span></td>
              <td>{p.savedBy ? `${p.savedBy.name}, ` : ""}{when(p.savedAt)}</td>
              <td className="pw-nowrap"><button className="pw-open" onClick={() => onOpen(p.id)}>{author && p.review?.state !== "WITH_CSO" ? "Edit" : "View"}<span className="pw-sr"> {p.content.name}</span></button></td>
            </tr>
          ))}</tbody>
        </table></div>
      )}
      {adding && <NewPathway store={store} onClose={() => setAdding(false)} onMade={onOpen} />}
    </section>
  );
}

function NewPathway({ store, onClose, onMade }: { store: Store; onClose: () => void; onMade: (id: string, file?: File) => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const [name, setName] = useState("");
  const [purpose, setPurpose] = useState("");
  const [from, setFrom] = useState<"blank" | "file" | "copy">("blank");
  const [readings, setReadings] = useState<string[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const make = async (e: FormEvent) => {
    e.preventDefault(); setBusy(true); setProblem(undefined);
    const p: AuthoredPathway = from === "copy" ? copyVirtualWard(name.trim(), purpose.trim(), rules["virtual-ward"].candidate) : newPathway(name.trim(), purpose.trim(), from === "blank" ? readings : []);
    try { const made = await store.create(p); onMade(made.id, from === "file" ? file ?? undefined : undefined); } catch (x) { setProblem((x as Error).message); setBusy(false); }
  };
  return (
    <dialog ref={box} className="ci-dialog" aria-labelledby="np-title" onClose={onClose}>
      <form onSubmit={make}>
        <h2 id="np-title">New pathway</h2>
        <label>Name<input required minLength={3} maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></label>
        <label>Who it is for, and what it should achieve<textarea required minLength={10} maxLength={1000} rows={3} value={purpose} onChange={(e) => setPurpose(e.target.value)} /></label>
        <fieldset>
          <legend>Start from</legend>
          {([["blank", "Blank"], ["file", "My Excel or JSON file"], ["copy", "A copy of Virtual Ward"]] as const).map(([k, l]) =>
            <label key={k} className="ci-tick"><input type="radio" name="from" checked={from === k} onChange={() => setFrom(k)} />{l}</label>)}
        </fieldset>
        {from === "blank" && (
          <fieldset>
            <legend>Readings it uses</legend>
            <ReadingPicker value={readings} onChange={setReadings} />
          </fieldset>
        )}
        {from === "file" && <label>File<input type="file" required accept=".xlsx,.json" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /><small>You check it before it is used.</small></label>}
        {problem && <p className="pw-error" role="alert">{problem}</p>}
        <div className="ci-buttons"><button type="button" onClick={onClose}>Cancel</button><button className="pw-primary" disabled={busy}>Create</button></div>
      </form>
    </dialog>
  );
}

export const ReadingPicker = ({ value, onChange, disabled }: { value: string[]; onChange: (v: string[]) => void; disabled?: boolean }) => (
  <div className="pw-picks">{READINGS.map((r) => (
    <label key={r.path} className="ci-tick"><input type="checkbox" disabled={disabled} checked={value.includes(r.path)} onChange={(e) => onChange(e.target.checked ? [...value, r.path] : value.filter((x) => x !== r.path))} />{r.label}</label>
  ))}</div>
);
