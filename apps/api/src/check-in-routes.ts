/**
 * Patient check-in drafts (MOD-02, session 5). Every save is kept as a new version, and the database refuses changes to old ones.
 * There is no way to publish one yet: the wording needs clinical review, and there is no patient app to send it to.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { appendAudit, canReadRules, GovernanceError, requirePermission, RULE_OWNER_ORG, type Db, type Permission, type Queryable } from "@vtx/governance";
import { checkInProblems, checkInShapeProblem, virtualWardCheckIn, type CheckIn } from "@vtx/mod-02-pathways";
import { canonicalSha256 } from "@vtx/rules-core";
import type { Session } from "./auth.js";

const ID = "VTX-VW-CHECK-IN";
interface Stored { version: number; content: CheckIn; savedBy: { name: string; registration: string } | null; savedAt: string | null }

export const createCheckInTables = (db: Db) => db.tx(async (q) => {
  await q.query("SELECT pg_advisory_xact_lock(860004)");
  await q.query(`CREATE TABLE IF NOT EXISTS check_in_versions (
    check_in_id text NOT NULL,
    version     integer NOT NULL CHECK (version > 0),
    owner_org   text NOT NULL,
    content     jsonb NOT NULL,
    sha256      text NOT NULL,
    saved_by    jsonb NOT NULL,
    saved_at    text NOT NULL,
    PRIMARY KEY (check_in_id, version)
  )`);
  await q.query("CREATE OR REPLACE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON check_in_versions FOR EACH STATEMENT EXECUTE FUNCTION append_only()");
});

export function registerCheckInRoutes(app: FastifyInstance, d: { db: Db; sessionOf: (r: FastifyRequest) => Session }) {
  const url = "/api/v1/check-ins/virtual-ward";
  const allow = (req: FastifyRequest, p: Permission) => {
    const { user } = d.sessionOf(req);
    requirePermission(user, p);
    if (!(p === "rule:read" ? canReadRules(user) : user.orgIds.includes(RULE_OWNER_ORG))) throw new GovernanceError(404, "CHECK_IN_NOT_FOUND", "This check-in was not found.");
    return user;
  };
  /** Version 0 is the built-in example, before anyone has saved. */
  const latest = async (q: Queryable): Promise<Stored> => {
    const [row] = await q.query<Stored>(`SELECT version, content, saved_by AS "savedBy", saved_at AS "savedAt" FROM check_in_versions WHERE check_in_id = $1 ORDER BY version DESC LIMIT 1`, [ID]);
    return row ?? { version: 0, content: virtualWardCheckIn, savedBy: null, savedAt: null };
  };

  app.get(url, async (req) => { allow(req, "rule:read"); return latest(d.db); });

  app.post<{ Body: { content: CheckIn; openedVersion: number } }>(`${url}/save`, {
    schema: { body: { type: "object", required: ["content", "openedVersion"], properties: { content: { type: "object" }, openedVersion: { type: "integer" } } } },
  }, async (req) => {
    const user = allow(req, "rule:author");
    const { content, openedVersion } = req.body;
    const problem = checkInShapeProblem(content);
    if (problem) throw new GovernanceError(422, "CHECK_IN_NOT_VALID", problem);
    return d.db.tx(async (q) => {
      await q.query("SELECT pg_advisory_xact_lock(860005)");
      const old = await latest(q);
      if (old.version !== openedVersion) throw new GovernanceError(409, "CHANGED_SINCE_OPENED", "Someone else saved this check-in after you opened it. Copy your wording, open the latest version and make your change there.");
      const sha256 = canonicalSha256(content);
      if (sha256 === canonicalSha256(old.content)) throw new GovernanceError(422, "NOTHING_CHANGED", "Nothing has changed, so there is nothing to save.");
      const version = old.version + 1;
      await q.query("INSERT INTO check_in_versions (check_in_id, version, owner_org, content, sha256, saved_by, saved_at) VALUES ($1,$2,$3,$4::text::jsonb,$5,$6::text::jsonb,$7)",
        [ID, version, RULE_OWNER_ORG, JSON.stringify(content), sha256, JSON.stringify({ name: user.name, registration: user.registration }), new Date().toISOString()]);
      await appendAudit(q, { type: "CHECK_IN_SAVED", orgId: RULE_OWNER_ORG, actor: user, subject: { checkInId: ID, version: String(version) }, detail: { sha256, openProblems: checkInProblems(content).length } });
      return latest(q);
    });
  });
}
