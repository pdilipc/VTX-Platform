/** Roles, permissions and segregation of duties (FR-05, FR-23, FR-33, NFR-04). */
import { GovernanceError } from "./errors.js";

export type StaffRole =
  | "PATHWAY_AUTHOR" | "SPECIALTY_AUTHOR" | "CSO_APPROVER"
  | "VIRTUAL_WARD_OPERATOR" | "MDT_CLINICIAN" | "MDT_COORDINATOR"
  | "VISITING_HCA" | "VISITING_NURSE" | "PLATFORM_ADMIN";

export type Permission =
  | "rule:read" | "rule:author" | "rule:submit" | "rule:review" | "rule:sign"
  | "audit:read" | "key:enrol" | "key:issue-code"
  | "admin:manage" | "directory:read" | "directory:manage" | "task:own" | "task:work" | "task:coordinate";

/** task:own: see and finish work given to you. task:work: also the role queues, the MDT and new tasks. */
const GRANTS: Record<StaffRole, readonly Permission[]> = {
  PATHWAY_AUTHOR: ["rule:read", "rule:author", "rule:submit"],
  SPECIALTY_AUTHOR: ["rule:read", "rule:author", "rule:submit"],
  CSO_APPROVER: ["rule:read", "rule:review", "rule:sign", "audit:read", "key:enrol"],
  VIRTUAL_WARD_OPERATOR: ["rule:read", "directory:read", "task:own", "task:work"],
  MDT_CLINICIAN: ["rule:read", "directory:read", "task:own", "task:work"],
  MDT_COORDINATOR: ["directory:read", "directory:manage", "task:own", "task:work", "task:coordinate"],
  // Their own visits and nothing else. Readings are recorded in the VTX HCA app, which scans the barcode (ADR 0013).
  VISITING_HCA: ["task:own"],
  VISITING_NURSE: ["task:own"],
  PLATFORM_ADMIN: ["audit:read", "key:issue-code", "admin:manage"], // cannot author, review or sign
};

export interface StaffUser {
  userId: string;
  name: string;
  /** GMC / NMC / HCPC number. Segregation of duties compares this, not the login. */
  registration: string;
  jobTitle: string;
  /** Organisations this person may act for (D4). */
  orgIds: string[];
  roles: StaffRole[];
}

export const permissionsOf = (u: StaffUser): Permission[] => [...new Set(u.roles.flatMap((r) => GRANTS[r]))];

export function requirePermission(u: StaffUser, p: Permission): void {
  if (!permissionsOf(u).includes(p)) {
    throw new GovernanceError(403, "PERMISSION_DENIED", `${u.name} does not have permission "${p}".`);
  }
}

export const normaliseRegistration = (r: string) => r.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Anyone who authored or edited the draft is barred from signing it, not only the last person to save it. */
export function assertNotContributor(u: StaffUser, contributors: string[]): void {
  if (contributors.map(normaliseRegistration).includes(normaliseRegistration(u.registration))) {
    throw new GovernanceError(403, "SELF_APPROVAL_BLOCKED", `${u.name} (${u.registration}) worked on this draft and cannot sign it off.`);
  }
}
