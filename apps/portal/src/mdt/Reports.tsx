/** #/reports: counts from VTX's own records, in the cards of the V3.1 prototype. Nothing is estimated: a card with nothing to count says why. */
import { useState } from "react";
import { REPORT_PERIODS, type Report, type ReportDays, type Reports as Data } from "@vtx/mod-01-mdt/reports-model";
import { Button, Card, Loading, Title, useGet } from "../ui";
import { Worktable } from "./Caseload";
import { ukTime } from "./shared";

const two = (n: number) => String(n).padStart(2, "0"), block = (i: number) => `${two(i * 2)}:00 to ${two(i * 2 + 2)}:00`;
const W = 640, H = 170, L = 30, T = 18, B = 24, STEP = (W - L) / 12, BAR = 24;

function ByTime({ byTime }: { byTime: number[] }) {
  const [table, setTable] = useState(false);
  const total = byTime.reduce((a, b) => a + b, 0), top = Math.max(4, Math.ceil(Math.max(...byTime) / 2) * 2), y = (n: number) => H - B - (n * (H - T - B)) / top;
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3"><div className="mr-auto"><h2 className="font-semibold">Alerts by time of day</h2><p className="text-sm text-soft">When each signal began, in UK time. All pathways. {total} {total === 1 ? "alert" : "alerts"}</p></div>
        {total > 0 && <Button onClick={() => setTable(!table)}>{table ? "Show chart" : "Show table"}</Button>}</div>
      {!total ? <p className="mt-3 text-sm">No alert was raised in this period.</p> : table ? <div className="mt-3 max-w-sm"><Worktable heads={["Time", "Alerts"]} rows={byTime.map((n, i) => ({ key: block(i), cells: [block(i), n] }))} /></div> : (
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`Alerts by time of day: ${byTime.flatMap((n, i) => (n ? [`${block(i)}, ${n}`] : [])).join(". ")}`} className="mt-3 w-full max-w-3xl text-[11px]">
          {[top / 2, top].map((v) => <g key={v}><line x1={L} x2={W} y1={y(v)} y2={y(v)} className="stroke-line" /><text x={L - 6} y={y(v) + 4} textAnchor="end" className="fill-soft">{v}</text></g>)}
          <line x1={L} x2={W} y1={y(0)} y2={y(0)} className="stroke-soft" />
          {byTime.map((n, i) => { const x = L + i * STEP + (STEP - BAR) / 2; return <g key={i}><title>{`${block(i)}: ${n} ${n === 1 ? "alert" : "alerts"}`}</title><rect x={L + i * STEP} y={T} width={STEP} height={H - T - B} fill="transparent" />
            {n > 0 && <><path d={`M${x} ${y(0)}V${y(n) + 4}a4 4 0 0 1 4 -4h${BAR - 8}a4 4 0 0 1 4 4V${y(0)}Z`} className="fill-plum-600" /><text x={x + BAR / 2} y={y(n) - 5} textAnchor="middle" className="fill-ink">{n}</text></>}
            <text x={x + BAR / 2} y={H - 7} textAnchor="middle" className="fill-soft">{two(i * 2)}</text></g>; })}
        </svg>
      )}
    </Card>
  );
}

const ReportCard = ({ r }: { r: Report }) => (
  <Card className="h-full">
    <h2 className="font-semibold">{r.title}</h2><p className="text-sm text-soft">For {r.who}</p>
    <p className="mt-2 text-sm">{r.body}</p>
    {r.none ? <p className="mt-3 text-sm"><b className="font-semibold">No data yet.</b> {r.none}</p>
      : <dl className="mt-3 divide-y divide-line text-sm">{r.stats.map((s) => <div key={s.label} className="flex justify-between gap-4 py-2"><dt className="text-soft">{s.label}</dt><dd className="text-right font-semibold">{s.value}</dd></div>)}</dl>}
  </Card>
);

export function Reports() {
  const [days, setDays] = useState<ReportDays>(7);
  const { data: d, error } = useGet<Data>(`/mdt/reports?days=${days}`);
  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3"><div className="mr-auto"><Title>Reports</Title><p className="mt-1 text-sm text-soft">Counted from what staff did in VTX, with made-up patients. Counts only, no names.{d && ` Up to ${ukTime(d.untilUtc)}.`}</p></div>
        <div role="group" aria-label="Period" className="flex flex-wrap gap-2">{([1, 7, 30] as const).map((n) => <Button key={n} aria-pressed={n === days} className={n === days ? "border-plum-600 font-semibold" : ""} onClick={() => setDays(n)}>{REPORT_PERIODS[n]}</Button>)}</div></div>
      {!d ? <Loading error={error} /> : <>
        <ByTime byTime={d.byTime} />
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">{d.reports.map((r) => <li key={r.id}><ReportCard r={r} /></li>)}</ul>
      </>}
    </div>
  );
}
