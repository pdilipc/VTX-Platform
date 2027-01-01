/** The first page for anyone with work of their own: what needs them now, then later today, then after. */
import { useEffect } from "react";
import type { MdtList, QueuedTask } from "@vtx/mod-01-mdt";
import type { Me } from "../api";
import { Card, Loading, Note, Title, useGet } from "../ui";
import { Duty, TaskRow, type QueueData } from "./Queues";
import { Rows, ukTime, useAction } from "./shared";

const london = (d: Date, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat("en-GB", { ...o, timeZone: "Europe/London" }).format(d);
const day = (d: Date) => london(d, { dateStyle: "short" });
const byTime = (a: QueuedTask, b: QueuedTask) => a.dueAtUtc.localeCompare(b.dueAtUtc);
const link = "font-semibold text-plum-600 underline underline-offset-2";

/** Work not yet accepted, urgent, or late comes first. The rest is split by the day it is due in the UK. */
export function sortToday(tasks: QueuedTask[], now: Date) {
  const urgent = (t: QueuedTask) => t.status === "OFFERED" || t.priority === "URGENT" || t.attention.length > 0;
  const rest = tasks.filter((t) => !urgent(t)).sort(byTime);
  const today = (t: QueuedTask) => day(new Date(t.dueAtUtc)) === day(now);
  return {
    now: tasks.filter(urgent).sort((a, b) => Number(b.priority === "URGENT") - Number(a.priority === "URGENT") || byTime(a, b)),
    later: rest.filter(today), after: rest.filter((t) => !today(t)),
  };
}

function SleepMdt() {
  const { data, error } = useGet<MdtList>("/mdt/list");
  const missing = data?.cases.filter((c) => c.missing.length > 0).length ?? 0;
  return (
    <Card>
      <h2 className="font-semibold">Sleep MDT</h2>
      {data
        ? <p className="mt-1 text-sm">The next list closes {ukTime(data.nextLockUtc)}. {data.cases.length} {data.cases.length === 1 ? "case is" : "cases are"} waiting{missing > 0 && <>, and <b>{missing} {missing === 1 ? "has" : "have"} results missing</b></>}. <a className={link} href="#/mdt">Open the list</a></p>
        : <p className="mt-1 text-sm text-soft">{error ? `The list could not be loaded. ${error}` : "Loading…"}</p>}
    </Card>
  );
}

export function Today({ me }: { me: Me }) {
  const { data, error, reload } = useGet<QueueData>("/mdt/queues");
  const act = useAction(reload);
  useEffect(() => { const id = setInterval(() => void reload(), 30_000); return () => clearInterval(id); }, [reload]);
  if (!data) return <Loading error={error} />;
  const now = new Date();
  const lists = sortToday(data.mine, now);
  const wholeTeam = me.permissions.includes("task:work");
  const rows = (items: QueuedTask[]) => items.map((t) => (
    <TaskRow key={t.taskId} t={t} names={data.names} alert={data.alerts.find((a) => a.taskId === t.taskId)} mine coordinator={false} team={[]} act={act} />
  ));
  return (
    <div className="space-y-5">
      <Title sub={london(now, { weekday: "long", day: "numeric", month: "long" })}>Today</Title>
      {error && <Note tone="bad">This page may be out of date. {error}</Note>}
      {act.problem}
      <Duty me={data.me} act={act} />
      {!wholeTeam && <p className="text-sm text-soft">Record readings in the VTX HCA app, which checks the patient's barcode. Here you accept your visits and say what was done.</p>}
      <Rows heading="Needs you now" count={lists.now.length} empty="Nothing is waiting for you right now.">{rows(lists.now)}</Rows>
      <Rows heading="Later today" count={lists.later.length} empty="Nothing else is due today.">{rows(lists.later)}</Rows>
      {lists.after.length > 0 && <Rows heading="After today" count={lists.after.length} empty="">{rows(lists.after)}</Rows>}
      {data.needsAttention && data.needsAttention.length > 0 && (
        <Card><h2 className="font-semibold">Needs someone to step in ({data.needsAttention.length})</h2>
          <p className="mt-1 text-sm">Work in the team with no cover, or that is late. <a className={link} href="#/queue">Open the queue</a></p></Card>
      )}
      {wholeTeam && data.me?.pathways.includes("sleep") && <SleepMdt />}
    </div>
  );
}
