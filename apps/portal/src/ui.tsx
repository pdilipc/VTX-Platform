import { useCallback, useEffect, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { get } from "./api";

export function useGet<T>(path: string) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  // A reload started before the address changed reads the new address, and a late answer for the old one is dropped.
  const now = useRef(path);
  now.current = path;
  const reload = useCallback(() => {
    const asked = now.current, mine = () => now.current === asked;
    return get<T>(asked).then((d) => { if (mine()) { setData(d); setError(null); } }, (e: Error) => { if (mine()) setError(e.message); });
  }, []);
  useEffect(() => { setData(null); void reload(); }, [path, reload]);
  return { data, error, reload };
}

const tones = { plain: "bg-plum-25 text-ink border-line", ok: "bg-ok-bg text-ok border-ok/30", bad: "bg-bad-bg text-bad border-bad/30", warn: "bg-warn-bg text-warn border-warn/30" };
export type Tone = keyof typeof tones;
export const Chip = ({ tone = "plain", wrap = false, children }: { tone?: Tone; wrap?: boolean; children: ReactNode }) =>
  <span className={`inline-block ${wrap ? "" : "whitespace-nowrap"} rounded-2xl border px-2.5 py-0.5 text-xs font-medium ${tones[tone]}`}>{children}</span>;

export const Card = ({ children, className = "" }: { children: ReactNode; className?: string }) =>
  <section className={`rounded-lg border border-line bg-white p-5 ${className}`}>{children}</section>;

export const Note = ({ tone, children }: { tone: Tone; children: ReactNode }) =>
  <div role={tone === "bad" ? "alert" : "status"} className={`rounded-lg border p-3 text-sm ${tones[tone]}`}>{children}</div>;

const kinds = {
  primary: "bg-plum-600 text-white hover:bg-plum-700 disabled:bg-line disabled:text-soft",
  danger: "border border-bad/40 bg-white text-bad hover:bg-bad-bg disabled:border-line disabled:text-soft",
  quiet: "border border-line bg-white text-plum-900 hover:bg-plum-50 disabled:text-soft",
};
export const Button = ({ kind = "quiet", className = "", ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { kind?: keyof typeof kinds }) =>
  <button type="button" {...p} className={`min-h-11 rounded-lg px-4 text-sm font-semibold ${kinds[kind]} ${className}`} />;

export const Title = ({ children, sub }: { children: ReactNode; sub?: ReactNode }) =>
  <div><h1 className="text-2xl font-semibold text-plum-900">{children}</h1>{sub && <p className="mt-1 text-sm text-soft">{sub}</p>}</div>;

export const Loading = ({ error }: { error: string | null }) => error ? <Note tone="bad">{error}</Note> : <p className="text-sm text-soft">Loading…</p>;
