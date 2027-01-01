/** What the patient's record holds: plain tables, the overnight trend, and the prototype's example plan. Nothing here is checked against a rule. */
import type { ExamplePlan as Plan, PatientRecord, RecordTable } from "@vtx/mod-01-mdt/record";
import { Card, Chip } from "../ui";

/** "!" and "?" at the start of a value mark something to look at, so it never rests on colour alone. */
const Value = ({ v }: { v: string }) => (/^[!?] /.test(v) ? <span className="font-semibold text-warn">{v}</span> : <>{v || <span className="text-soft">–</span>}</>);

export function Table({ t }: { t: RecordTable }) {
  return (
    <Card>
      <h2 className="font-semibold">{t.title}</h2>
      {t.note && <p className="mt-1 max-w-prose text-sm text-soft">{t.note}</p>}
      <table className="mt-3 w-full text-left text-sm">
        <thead className="sr-only md:not-sr-only"><tr className="text-soft">{t.columns.map((c) => <th key={c} scope="col" className="pb-2 pr-4 font-normal">{c}</th>)}</tr></thead>
        <tbody>{t.rows.map((r, i) => (
          <tr key={i} className="block border-t border-line py-2 md:table-row md:py-0">{r.map((v, j) => (
            <td key={j} className={`block py-0.5 pr-4 align-top md:table-cell md:py-3 ${j === 0 ? "font-semibold" : ""}`}>{j > 0 && <span className="text-soft md:hidden">{t.columns[j]}: </span>}<Value v={v} /></td>
          ))}</tr>
        ))}</tbody>
      </table>
    </Card>
  );
}
export const Tables = ({ list }: { list: RecordTable[] | undefined }) => <>{list?.map((t) => <Table key={t.title} t={t} />)}</>;

const W = 640, H = 200, L = 34, R = 10, T = 14, B = 26;
export function Trend({ t }: { t: NonNullable<PatientRecord["trend"]> }) {
  const all = [...t.points.map((p) => p.value), ...t.usual, t.exampleLimit];
  const lo = Math.floor(Math.min(...all) / 4) * 4, hi = Math.ceil((Math.max(...all) + 1) / 4) * 4;
  const x = (i: number) => L + (i * (W - L - R)) / (t.points.length - 1), y = (v: number) => T + ((hi - v) * (H - T - B)) / (hi - lo);
  const ticks = Array.from({ length: (hi - lo) / 4 + 1 }, (_, i) => lo + i * 4);
  const last = t.points.at(-1)!;
  return (
    <Card>
      <h2 className="font-semibold">{t.title}</h2>
      <p className="mt-1 text-sm text-soft">Last night {last.value} {t.unit}. Usual {t.usual[0]} to {t.usual[1]} (grey band). The dashed line is the prototype's example limit, {t.exampleLimit}. It is not confirmed and raises no alert.</p>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${t.title}: ${t.points.map((p) => `${p.day} ${p.value}`).join(", ")}`} className="mt-3 w-full max-w-3xl text-[11px]">
        <rect x={L} width={W - L - R} y={y(t.usual[1])} height={y(t.usual[0]) - y(t.usual[1])} className="fill-line" />
        {ticks.map((v) => <g key={v}><line x1={L} x2={W - R} y1={y(v)} y2={y(v)} className="stroke-line" /><text x={L - 6} y={y(v) + 4} textAnchor="end" className="fill-soft">{v}</text></g>)}
        <line x1={L} x2={W - R} y1={y(t.exampleLimit)} y2={y(t.exampleLimit)} strokeDasharray="5 4" className="stroke-soft" />
        <polyline points={t.points.map((p, i) => `${x(i)},${y(p.value)}`).join(" ")} fill="none" strokeWidth="2" className="stroke-ink" />
        {t.points.map((p, i) => <circle key={p.day} cx={x(i)} cy={y(p.value)} r={p.value >= t.exampleLimit ? 5 : 3.5} className={p.value >= t.exampleLimit ? "fill-warn" : "fill-ink"}><title>{p.day}: {p.value} {t.unit}</title></circle>)}
        {t.points.map((p, i) => (p.value >= t.exampleLimit ? <text key={p.day} x={x(i)} y={y(p.value) - 9} textAnchor={i === t.points.length - 1 ? "end" : "middle"} className="fill-ink font-semibold">{p.value}</text> : null))}
        {t.points.map((p, i) => ((i % 4 === 0 && i < t.points.length - 2) || i === t.points.length - 1 ? <text key={p.day} x={x(i)} y={H - 8} textAnchor={i === 0 ? "start" : i === t.points.length - 1 ? "end" : "middle"} className="fill-soft">{p.day}</text> : null))}
      </svg>
    </Card>
  );
}

const TONE = { Urgent: ["bad", "▲"], Review: ["warn", "!"], "No data": ["warn", "?"] } as const;
export function ExamplePlan({ p }: { p: Plan }) {
  return (
    <Card>
      <h2 className="font-semibold">Escalation plan, example</h2>
      <p className="mt-1 text-sm">{p.heading}</p>
      <p className="mt-3 rounded-lg border border-line p-3 text-sm"><b>! Not confirmed, and not in force.</b> The clinical lead has not confirmed these numbers. VTX does not check readings against them and will not raise an alert from them.</p>
      <table className="mt-3 w-full text-left text-sm">
        <thead className="sr-only md:not-sr-only"><tr className="text-soft">{["Rule", "When", "Level", "What happens", "From"].map((h) => <th key={h} scope="col" className="pb-2 pr-4 font-normal">{h}</th>)}</tr></thead>
        <tbody>{p.rules.map((r) => (
          <tr key={r.id} className="block border-t border-line py-2 md:table-row md:py-0">
            <td className="block pr-4 align-top font-semibold md:table-cell md:py-3">{r.id}</td><td className="block py-0.5 pr-4 align-top md:table-cell md:py-3">{r.when}</td>
            <td className="block py-0.5 pr-4 align-top md:table-cell md:py-3"><Chip tone={TONE[r.level][0]}>{TONE[r.level][1]} {r.level}</Chip></td>
            <td className="block py-0.5 pr-4 align-top md:table-cell md:py-3">{r.action}</td><td className="block py-0.5 align-top text-soft md:table-cell md:py-3">{r.source}</td>
          </tr>
        ))}</tbody>
      </table>
      <p className="mt-3 text-sm text-soft">{p.merge}</p>
    </Card>
  );
}
