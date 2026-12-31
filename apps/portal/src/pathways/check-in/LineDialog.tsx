import { useEffect, useRef, useState } from "react";
import { isBand, type Link, type Severity } from "@vtx/mod-02-pathways";

const LEVELS: { id: Severity; label: string; means: string }[] = [
  { id: "green", label: "Green", means: "No alert" },
  { id: "amber", label: "Amber", means: "Alert the care team" },
  { id: "red", label: "Red", means: "Urgent alert" },
];

/** Opened by clicking an arrow: how serious it is when a patient goes this way. */
export function LineDialog({ link, from, readOnly, onKeep, onRemove, onClose }: {
  link: Link; from: string; readOnly: boolean; onKeep: (s: Severity | undefined) => void; onRemove: () => void; onClose: () => void;
}) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => { box.current?.showModal(); }, []);
  const [level, setLevel] = useState(link.severity);
  const byRule = isBand(link.port) || link.port === "normal";
  return (
    <dialog ref={box} className="ci-dialog ci-line" aria-labelledby="ci-line-title" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); onKeep(level); }}>
        <h2 id="ci-line-title">Severity</h2>
        <p>{from}</p>
        {byRule ? <p>The Virtual Ward rule and the patient's own thresholds decide this one, so it can't be changed here.</p> : (
          <fieldset disabled={readOnly}>
            <legend className="pw-sr">Severity of this line</legend>
            {LEVELS.map((l) => <label key={l.id} className="ci-level"><input type="radio" name="severity" checked={level === l.id} onChange={() => setLevel(l.id)} /><i data-level={l.id} aria-hidden="true" /><b>{l.label}</b><span>{l.means}</span></label>)}
          </fieldset>
        )}
        <div className="ci-buttons">
          {!readOnly && <button type="button" className="ci-remove" onClick={onRemove}>Delete line</button>}
          {byRule || readOnly ? <button type="button" onClick={onClose}>Close</button> : <><button type="button" onClick={onClose}>Cancel</button><button className="pw-primary">OK</button></>}
        </div>
      </form>
    </dialog>
  );
}
