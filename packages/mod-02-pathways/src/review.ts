/**
 * A written pathway as the Clinical Safety Officer signs it: the rules, which the review screen already compares row by
 * row, and everything else. The rest is turned into plain lines, so nothing in it is signed unseen and two versions can be compared.
 */
import type { JdmGraph } from "@vtx/rules-core";
import { EXPECTED, FOLLOW_UP_ASKS, OVERDUE_HOURS, READINGS, type AuthoredPathway } from "./authored.js";
import { portsOf, STEP_TYPES, type CheckIn } from "./check-in.js";

export type PathwayContent = Omit<AuthoredPathway, "graph">;
export function splitPathway({ graph, ...content }: AuthoredPathway): { graph: JdmGraph; content: PathwayContent } { return { graph, content }; }
export const joinPathway = (content: PathwayContent, graph: JdmGraph): AuthoredPathway => ({ ...content, graph });

export interface ReviewSection { title: string; lines: string[] }

/** Every part of the pathway except its rules. Anything the author can set has to show here. Only where boxes sit on the diagram is left out. */
export function describePathway(p: PathwayContent): ReviewSection[] {
  const items = [...READINGS.filter((r) => p.readings.includes(r.path)), ...p.details];
  const value = (v: unknown) => (v === null || v === undefined ? "missing" : v === true ? "yes" : v === false ? "no" : String(v));
  return [
    { title: "About", lines: [`Name: ${p.name}`, `Purpose: ${p.purpose}`, `The result is in: ${p.resultField}`, ...(p.copiedFrom ? [`Started as a copy of ${p.copiedFrom}, and keeps each patient's own thresholds`] : [])] },
    { title: "What it collects", lines: items.map((d) => `${d.label} (${d.path}): ${d.kind === "number" ? `number from ${d.min} to ${d.max}${d.unit ? ` ${d.unit}` : ""}` : d.kind === "boolean" ? "yes or no" : `one of ${d.options.join("; ")}`}${READINGS.some((r) => r.path === d.path) ? ", measured by the patient" : ", given by the care team"}`) },
    { title: "Check-in", lines: checkInLines(p.checkIn) },
    { title: "Follow-up (CIFU)", lines: p.followUps.map((f) => `${f.name}, ${f.after} ${f.unit} after the start. Asks for: ${f.asks.map((a) => FOLLOW_UP_ASKS[a]).join(", ")}. "${f.text}" If nothing arrives in ${OVERDUE_HOURS} hours, the coordinator gets a task.`) },
    { title: "Safety tests", lines: p.tests.map((t) => `${t.name}: should get "${(EXPECTED as Record<string, string>)[t.expected] ?? t.expected}". ${items.map((i) => `${i.label} ${value(t.values[i.path])}`).join(", ")}`) },
  ];
}

function checkInLines(c: CheckIn): string[] {
  const names = new Map(c.steps.map((s, i) => [s.id, `${i + 1} ${s.name}`]));
  const to = (from: string, port: string) => {
    const l = c.links.find((x) => x.from === from && x.port === port);
    return l ? { text: l.to === "end" ? "the end" : `step ${names.get(l.to) ?? l.to}`, alert: l.severity === "red" || l.severity === "amber" ? `, ${l.severity} alert` : "" } : { text: "nowhere", alert: "" };
  };
  return [`Starts with ${to("start", "next").text}`, ...c.steps.map((s) => {
    const extra = s.type === "choice" ? ` Answers: ${s.options.map((o) => (o.teamLabel && o.teamLabel !== o.label ? `${o.label} (the team sees "${o.teamLabel}")` : o.label)).join("; ")}.`
      : s.type === "score" ? ` From 0 (${s.minLabel}) to ${s.max} (${s.maxLabel}).`
      : s.type === "measure" ? ` Reading: ${s.field}, ${s.form === "device" ? "from a device" : "typed in"}${s.comment ? ", with a note" : ""}.`
      : s.type === "wait" ? ` Waits ${s.minutes} minutes.` : "";
    const ways = portsOf(s).map((p) => ({ name: p.label || "Next", ...to(s.id, p.id) }));
    const same = ways.every((w) => w.text === ways[0]!.text && w.alert === ways[0]!.alert);
    const next = same ? ` Then ${ways[0]!.text}${ways[0]!.alert}.` : ` ${ways.map((w) => `${w.name}: ${w.text}${w.alert}`).join("; ")}.`;
    return `${names.get(s.id)} (${STEP_TYPES[s.type]}): "${s.text}"${s.help ? ` Help: "${s.help}"` : ""}${extra}${next}`;
  })];
}
