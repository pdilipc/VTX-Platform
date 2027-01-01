/**
 * Staff sign-in. This is a STUB: it signs in a synthetic person without a
 * password so the workflow can be built and tested. It is registered only when
 * devSignIn is set, and server.ts refuses that in production. Verada staff SSO
 * replaces the sign-in route; the session and permission checks stay.
 */
import { randomBytes } from "node:crypto";
import cookie from "@fastify/cookie";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { canReadRules, GovernanceError, permissionsOf, recordAudit, type Db, type StaffUser } from "@vtx/governance";

export interface Session { id: string; user: StaffUser; expiresAt: number }
const COOKIE = "vtx_session";
const HOURS = 8;

/** Synthetic people. Names and registrations are the personas in VTX-SDB-004 and VTX-FRD-004, not real records. */
export const DEV_STAFF: StaffUser[] = [
  { userId: "u-patel", name: "Dr R. Patel", registration: "GMC-6098765", jobTitle: "Clinical Safety Officer", orgIds: ["verada-health-ltd"], roles: ["CSO_APPROVER"] },
  { userId: "u-banerjee", name: "Dr S. Banerjee", registration: "GMC-4512890", jobTitle: "Pathway Author", orgIds: ["verada-health-ltd", "verada-clinics-ltd"], roles: ["PATHWAY_AUTHOR"] },
  { userId: "u-dual", name: "Demo Author-CSO", registration: "DEMO-0001", jobTitle: "Pathway Author and CSO", orgIds: ["verada-health-ltd"], roles: ["PATHWAY_AUTHOR", "CSO_APPROVER"] },
  { userId: "u-hub", name: "Demo Hub Nurse", registration: "NMC-00A0001Z", jobTitle: "Virtual Hub Nurse", orgIds: ["verada-clinics-ltd"], roles: ["VIRTUAL_WARD_OPERATOR"] },
  // MDT demo team (MOD-01). The numbers have the right shape but are made up.
  { userId: "u-coord", name: "Demo MDT Coordinator", registration: "DEMO-0005", jobTitle: "MDT and Care Coordinator", orgIds: ["verada-clinics-ltd"], roles: ["MDT_COORDINATOR"] },
  { userId: "u-sleep-a", name: "Demo Sleep Physician A", registration: "GMC-0000001", jobTitle: "Sleep Physician", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-sleep-b", name: "Demo Sleep Physician B", registration: "GMC-0000002", jobTitle: "Sleep Physician", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-ward-md", name: "Demo Virtual Ward Doctor", registration: "GMC-0000004", jobTitle: "Virtual Ward Doctor", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-pharm", name: "Demo Prescribing Pharmacist", registration: "GPhC-0000001", jobTitle: "Independent Prescriber Pharmacist", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-physio", name: "Demo Sleep Physiologist", registration: "DEMO-0007", jobTitle: "Sleep Physiologist", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-phleb", name: "Demo Phlebotomist", registration: "DEMO-0008", jobTitle: "Phlebotomist", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-admin", name: "Demo Platform Admin", registration: "DEMO-0003", jobTitle: "Platform Admin", orgIds: ["verada-health-ltd"], roles: ["PLATFORM_ADMIN"] },
  { userId: "u-hca", name: "Demo Visiting HCA", registration: "DEMO-0004", jobTitle: "Visiting HCA", orgIds: ["verada-clinics-ltd"], roles: ["VISITING_HCA"] },
  // The people in the V3.1 MDT prototype whose screens exist. apps/portal/src/signin/roles.ts describes every role.
  { userId: "u-okafor", name: "S. Okafor RN", registration: "NMC-00A0003Z", jobTitle: "Virtual Nurse", orgIds: ["verada-clinics-ltd"], roles: ["VIRTUAL_WARD_OPERATOR"] },
  { userId: "u-night", name: "Demo Night Nurse", registration: "NMC-00A0009Z", jobTitle: "Virtual Nurse, nights", orgIds: ["verada-clinics-ltd"], roles: ["VIRTUAL_WARD_OPERATOR"] },
  { userId: "u-rao", name: "Dr K. Rao", registration: "GMC-0000005", jobTitle: "Verada GP", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-shah", name: "R. Shah", registration: "GPhC-0000002", jobTitle: "Clinical Pharmacist", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-mensah", name: "Dr A. Mensah", registration: "HCPC-PYL000002", jobTitle: "Mental Health Practitioner", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-hussain", name: "Dr F. Hussain", registration: "GMC-0000006", jobTitle: "Respiratory Lead", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-hughes", name: "L. Hughes RN", registration: "NMC-00A0004Z", jobTitle: "Respiratory Nurse", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-osei", name: "Dr L. Osei", registration: "GMC-0000007", jobTitle: "Neurorehab Lead", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-jpatel", name: "J. Patel RN", registration: "NMC-00A0007Z", jobTitle: "Neurorehab Nurse", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-clarke", name: "M. Clarke", registration: "HCPC-OT000002", jobTitle: "OT, recoveriX Technician", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-mehta", name: "Dr P. Mehta", registration: "GMC-0000008", jobTitle: "Cardiovascular Lead", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-evans", name: "M. Evans RN", registration: "NMC-00A0008Z", jobTitle: "Cardiovascular Nurse", orgIds: ["verada-clinics-ltd"], roles: ["MDT_CLINICIAN"] },
  { userId: "u-grant", name: "L. Grant", registration: "NMC-00A0005Z", jobTitle: "Clinical Safety Officer", orgIds: ["verada-health-ltd"], roles: ["CSO_APPROVER"] },
  { userId: "u-hale", name: "K. Hale", registration: "DEMO-0009", jobTitle: "System Administrator", orgIds: ["verada-health-ltd"], roles: ["PLATFORM_ADMIN"] },
  { userId: "u-reid", name: "A. Reid RN", registration: "NMC-00A0006Z", jobTitle: "Community Nurse", orgIds: ["verada-clinics-ltd"], roles: ["VISITING_NURSE"] },
  { userId: "u-brown", name: "T. Brown", registration: "DEMO-0010", jobTitle: "Healthcare Assistant", orgIds: ["verada-clinics-ltd"], roles: ["VISITING_HCA"] },
];

export async function registerAuth(app: FastifyInstance, opts: { db: Db; staff: StaffUser[]; devSignIn: boolean; secureCookie: boolean }) {
  await app.register(cookie);
  const sessions = new Map<string, Session>();

  const view = (u: StaffUser) => ({ userId: u.userId, name: u.name, registration: u.registration, jobTitle: u.jobTitle, orgIds: u.orgIds, roles: u.roles, permissions: permissionsOf(u), readsPathways: canReadRules(u) });

  const sessionOf = (req: FastifyRequest): Session => {
    const s = sessions.get(req.cookies[COOKIE] ?? "");
    if (!s || s.expiresAt < Date.now()) throw new GovernanceError(401, "NOT_SIGNED_IN", "Sign in to continue.");
    return s;
  };

  if (opts.devSignIn) {
    app.get("/api/v1/auth/dev-staff", async () => opts.staff.map(view));
    app.post<{ Body: { userId: string } }>("/api/v1/auth/dev-sign-in", {
      schema: { body: { type: "object", required: ["userId"], properties: { userId: { type: "string", maxLength: 100 } } } },
    }, async (req, reply) => {
      const user = opts.staff.find((u) => u.userId === req.body.userId);
      if (!user) throw new GovernanceError(401, "UNKNOWN_USER", "Unknown staff member.");
      if (!permissionsOf(user).length) throw new GovernanceError(403, "NO_ACCESS", "This account has no access to the staff portal.");
      const now = Date.now();
      for (const [id, s] of sessions) if (s.expiresAt < now) sessions.delete(id);
      const session: Session = { id: randomBytes(32).toString("base64url"), user, expiresAt: now + HOURS * 3_600_000 };
      sessions.set(session.id, session);
      await recordAudit(opts.db, { type: "STAFF_SIGNED_IN", orgId: user.orgIds[0]!, actor: user, subject: { userId: user.userId }, detail: { method: "DEV_STUB" } });
      reply.setCookie(COOKIE, session.id, { path: "/", httpOnly: true, sameSite: "strict", secure: opts.secureCookie, maxAge: HOURS * 3600 });
      return view(user);
    });
  }
  app.get("/api/v1/auth/me", async (req) => view(sessionOf(req).user));
  app.post("/api/v1/auth/sign-out", async (req, reply) => {
    sessions.delete(req.cookies[COOKIE] ?? "");
    reply.clearCookie(COOKIE, { path: "/" });
    return { ok: true };
  });
  return { sessionOf };
}
