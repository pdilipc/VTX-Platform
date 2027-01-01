import type { Permission, StaffRole } from "@vtx/governance";

export interface Me { userId: string; name: string; registration: string; jobTitle: string; roles: StaffRole[]; permissions: Permission[];
  /** Their organisation may read the pathways. The API shows them to nobody else. */
  readsPathways: boolean }

export class ApiError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
  const r = await fetch(`/api/v1${path}`, { method, ...(body === undefined ? {} : { headers: { "content-type": "application/json" }, body: JSON.stringify(body) }) })
    .catch(() => { throw new ApiError(0, "OFFLINE", "The VTX server cannot be reached."); });
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, data.error ?? "ERROR", data.message ?? "The VTX server did not answer.");
  return data as T;
}
export const get = <T,>(path: string) => send<T>("GET", path);
export const post = <T,>(path: string, body: unknown = {}) => send<T>("POST", path, body);

/** Demo only: become another person. The portal then shows their screens without loading everything again. */
export const SIGNED_IN = "vtx-signed-in";
export const demoSignIn = async (userId: string) => { const me = await post<Me>("/auth/dev-sign-in", { userId }); return Object.assign(() => { window.dispatchEvent(new CustomEvent(SIGNED_IN, { detail: me })); }, { me }); };

export const when = (iso: string | null | undefined) =>
  iso ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(iso)) + " UTC" : "Not recorded";
