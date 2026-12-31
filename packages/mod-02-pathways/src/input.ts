import type { InputField, InputProblem, Json } from "./types.js";

export function getPath(obj: Json, path: string): any {
  return path.split(".").reduce<any>((o, k) => (o == null ? undefined : o[k]), obj);
}

/** Returns a copy of `obj` with `path` set. */
export function setPath(obj: Json, path: string, value: unknown): Json {
  const [head, ...rest] = path.split(".") as [string, ...string[]];
  return { ...obj, [head]: rest.length ? setPath(obj?.[head] ?? {}, rest.join("."), value) : value };
}

/** Finds fields that are missing or physically impossible. It does not judge what is clinically normal. */
export function findInputProblems(fields: InputField[], input: Json): InputProblem[] {
  const out: InputProblem[] = [];
  for (const f of fields) {
    const v = getPath(input, f.path);
    const { path, label } = f;
    if (v === null || v === undefined || v === "") out.push({ path, label, reason: "missing" });
    else if (f.kind === "number" && (typeof v !== "number" || !Number.isFinite(v) || v < f.min || v > f.max))
      out.push({ path, label, reason: "impossible value" });
    else if (f.kind === "boolean" && typeof v !== "boolean") out.push({ path, label, reason: "impossible value" });
    else if (f.kind === "choice" && !f.options.includes(v)) out.push({ path, label, reason: "impossible value" });
  }
  return out;
}

export function describeProblems(problems: InputProblem[]): string {
  return problems.map((p) => `${p.label} (${p.reason})`).join(", ");
}
