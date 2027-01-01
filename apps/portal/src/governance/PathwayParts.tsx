import { describePathway, type PathwayContent } from "@vtx/mod-02-pathways";
import { Card, Chip } from "../ui";

/** Everything in a written pathway besides its rules, in plain lines. With a live version to compare, new and removed lines are marked. */
export default function PathwayParts({ now, live }: { now: Record<string, unknown>; live: Record<string, unknown> | null }) {
  const before = live ? describePathway(live as unknown as PathwayContent) : null;
  return <>{describePathway(now as unknown as PathwayContent).map(({ title, lines }, s) => {
    const old = before?.[s]?.lines;
    const rows: { text: string; mark?: "New" | "Removed" }[] = [];
    for (let i = 0; i < Math.max(lines.length, old?.length ?? 0); i++) {
      if (old?.[i] !== undefined && !lines.includes(old[i]!)) rows.push({ text: old[i]!, mark: "Removed" });
      if (lines[i] !== undefined) rows.push(old && !old.includes(lines[i]!) ? { text: lines[i]!, mark: "New" } : { text: lines[i]! });
    }
    const changed = rows.filter((r) => r.mark).length;
    return (
      <Card key={title}>
        <details open={title !== "Safety tests" || changed > 0}>
          <summary className="cursor-pointer font-semibold">{title}{lines.length > 1 && title !== "About" ? ` (${title === "Check-in" ? lines.length - 1 : lines.length})` : ""} {old && <Chip tone={changed ? "warn" : "plain"}>{changed ? "Changed" : "Same as live"}</Chip>}</summary>
          {rows.length ? <ul className="mt-3 divide-y divide-line text-sm">{rows.map((r, i) => (
            <li key={i} className={`py-2 break-words ${r.mark === "Removed" ? "text-soft" : ""}`}>{r.mark && <><Chip tone={r.mark === "New" ? "ok" : "bad"}>{r.mark}</Chip>{" "}</>}{r.mark === "Removed" ? <del>{r.text}</del> : r.text}</li>
          ))}</ul> : <p className="mt-3 text-sm text-soft">None.</p>}
        </details>
      </Card>
    );
  })}</>;
}
