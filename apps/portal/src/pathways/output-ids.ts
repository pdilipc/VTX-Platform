/**
 * The rule editor shows an empty cell for a result column whose id has a dot in it, such as "out-triage.redFlag", and would
 * save an edit there under the wrong name. So the editor gets ids without dots, and its changes are put back before saving.
 * The stored rules keep their ids, because changing them would change the hash the CSO signs.
 */
type Table = { outputs?: { id: string }[]; rules?: Record<string, unknown>[] };
const DOT = "__dot__";
const hide = (id: string) => id.replaceAll(".", DOT);

function rename<T extends object>(table: T, from: (id: string) => boolean, to: (id: string) => string): T {
  const t = table as Table;
  const ids = new Map((t.outputs ?? []).filter((o) => from(o.id)).map((o) => [o.id, to(o.id)]));
  if (!ids.size) return table;
  return {
    ...table,
    outputs: t.outputs!.map((o) => ({ ...o, id: ids.get(o.id) ?? o.id })),
    rules: t.rules?.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [ids.get(k) ?? k, v]))),
  };
}
export const forEditor = <T extends object>(table: T): T => rename(table, (id) => id.includes("."), hide);
export const fromEditor = <T extends object>(table: T): T => rename(table, (id) => id.includes(DOT), (id) => id.replaceAll(DOT, "."));
