import type { AuthoredPathway } from "@vtx/mod-02-pathways";
import { get, post } from "../../api";

/** Where the newest version that went to the CSO stands. `same`: the saved draft is exactly that version. */
export interface SentForReview {
  semanticVersion: string; state: "WITH_CSO" | "RETURNED" | "SIGNED" | "STOPPED"; same: boolean; at: string | null; live: string | null;
  feedback: { notes: string; returnedBy: { name: string }; returnedAt: string } | null;
}
export interface Stored { id: string; version: number; content: AuthoredPathway; savedBy: { name: string } | null; savedAt: string; review?: SentForReview | null }
export interface SendForm { hazardLogId: string; safetyRationale: string; changeSummary: string }
export interface Store {
  list(): Promise<Stored[]>;
  get(id: string): Promise<Stored>;
  create(content: AuthoredPathway): Promise<Stored>;
  save(id: string, content: AuthoredPathway, openedVersion: number): Promise<Stored>;
  /** Missing without signing in: there is no CSO to send to. */
  submit?(id: string, openedVersion: number, form: SendForm): Promise<Stored>;
}

const URL = "/authored-pathways";
export const serverStore: Store = {
  list: () => get(URL), get: (id) => get(`${URL}/${encodeURIComponent(id)}`),
  create: (content) => post(URL, { content }), save: (id, content, openedVersion) => post(`${URL}/${encodeURIComponent(id)}/save`, { content, openedVersion }),
  submit: (id, openedVersion, form) => post(`${URL}/${encodeURIComponent(id)}/submit`, { openedVersion, ...form }),
};

/** For trying it without signing in: kept in this browser only, or until the page closes if the browser refuses. */
const KEY = "vtx.authored-pathways";
let kept: Stored[] | undefined;
const all = () => { if (!kept) try { kept = JSON.parse(localStorage.getItem(KEY) ?? "[]") as Stored[]; } catch { kept = []; } return kept!; };
const put = (s: Stored) => { kept = [s, ...all().filter((x) => x.id !== s.id)]; try { localStorage.setItem(KEY, JSON.stringify(kept)); } catch { /* storage is optional */ } return s; };
const stamp = (id: string, version: number, content: AuthoredPathway): Stored => ({ id, version, content, savedBy: null, savedAt: new Date().toISOString() });
export const browserStore: Store = {
  list: async () => all(),
  get: async (id) => { const s = all().find((x) => x.id === id); if (!s) throw new Error("This pathway was not found in this browser."); return s; },
  create: async (content) => put(stamp(`TRY-${crypto.randomUUID().slice(0, 8)}`, 1, content)),
  save: async (id, content, v) => put(stamp(id, v + 1, content)),
};
