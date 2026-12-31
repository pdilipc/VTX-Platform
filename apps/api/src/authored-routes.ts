/**
 * Pathways a clinician writes (MOD-02, session 6). Every save is a new version, and the database refuses changes to old ones.
 * There is no route to submit or publish one: the CSO sign-off covers a rule only, not yet a whole pathway.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { appendAudit, GovernanceError, requirePermission, RULE_OWNER_ORG, type Db, type Permission, type Queryable } from "@vtx/governance";
import { authoredShapeProblem, examplePathways, pathwayFor, type AuthoredPathway } from "@vtx/mod-02-pathways";
import { canonicalSha256, normaliseJdmGraph } from "@vtx/rules-core";
import type { Session } from "./auth.js";

interface Stored { id: string; version: number; content: AuthoredPathway; savedBy: { name: string }; savedAt: string }

export const createAuthoredTables = (db: Db) => db.tx(async (q) => {
  await q.query("SELECT pg_advisory_xact_lock(860006)");
  await q.query(`CREATE TABLE IF NOT EXISTS authored_pathways (
    pathway_id text NOT NULL,
    version    integer NOT NULL CHECK (version > 0),
    owner_org  text NOT NULL,
    content    jsonb NOT NULL,
    sha256     text NOT NULL,
    saved_by   jsonb NOT NULL,
    saved_at   text NOT NULL,
    PRIMARY KEY (pathway_id, version)
  )`);
  await q.query("CREATE OR REPLACE TRIGGER append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON authored_pathways FOR EACH STATEMENT EXECUTE FUNCTION append_only()");
});

const COLUMNS = `pathway_id AS id, version, content, saved_by AS "savedBy", saved_at AS "savedAt"`;

/** Test systems only. Adds each finished example once, and never touches one that somebody has since edited. */
export const loadExamplePathways = (db: Db) => db.tx(async (q) => {
  for (const { id, content } of examplePathways()) {
    const clean = { ...content, graph: normaliseJdmGraph(content.graph) };
    await q.query(`INSERT INTO authored_pathways (pathway_id, version, owner_org, content, sha256, saved_by, saved_at)
      SELECT $1::text, 1, $2, $3::text::jsonb, $4, $5::text::jsonb, $6 WHERE NOT EXISTS (SELECT 1 FROM authored_pathways WHERE pathway_id = $1::text)`,
      [id, RULE_OWNER_ORG, JSON.stringify(clean), canonicalSha256(clean), JSON.stringify({ name: "VTX examples", registration: "DEMO" }), new Date().toISOString()]);
  }
});

export function registerAuthoredRoutes(app: FastifyInstance, d: { db: Db; sessionOf: (r: FastifyRequest) => Session }) {
  const base = "/api/v1/authored-pathways";
  const allow = (req: FastifyRequest, p: Permission) => {
    const { user } = d.sessionOf(req);
    requirePermission(user, p);
    if (!user.orgIds.includes(RULE_OWNER_ORG)) throw new GovernanceError(404, "PATHWAY_NOT_FOUND", "This pathway was not found.");
    return user;
  };
  const latest = async (q: Queryable, id: string) =>
    (await q.query<Stored>(`SELECT ${COLUMNS} FROM authored_pathways WHERE pathway_id = $1 ORDER BY version DESC LIMIT 1`, [id]))[0];
  const checked = (content: AuthoredPathway): AuthoredPathway => {
    const problem = authoredShapeProblem(content);
    if (problem) throw new GovernanceError(422, "PATHWAY_NOT_VALID", problem);
    return { ...content, graph: normaliseJdmGraph(content.graph) };
  };
  const store = async (q: Queryable, user: ReturnType<typeof allow>, id: string, version: number, content: AuthoredPathway) => {
    const sha256 = canonicalSha256(content);
    await q.query("INSERT INTO authored_pathways (pathway_id, version, owner_org, content, sha256, saved_by, saved_at) VALUES ($1,$2,$3,$4::text::jsonb,$5,$6::text::jsonb,$7)",
      [id, version, RULE_OWNER_ORG, JSON.stringify(content), sha256, JSON.stringify({ name: user.name, registration: user.registration }), new Date().toISOString()]);
    await appendAudit(q, { type: "PATHWAY_SAVED", orgId: RULE_OWNER_ORG, actor: user, subject: { pathwayId: id, version: String(version) }, detail: { sha256, name: content.name } });
    return (await latest(q, id))!;
  };
  const schema = (extra: Record<string, unknown> = {}) => ({ schema: { body: { type: "object", required: ["content", ...Object.keys(extra)], properties: { content: { type: "object" }, ...extra } } } });

  app.get(base, async (req) => {
    allow(req, "rule:read");
    return d.db.query<Stored>(`SELECT DISTINCT ON (pathway_id) ${COLUMNS} FROM authored_pathways ORDER BY pathway_id, version DESC`);
  });
  app.get<{ Params: { id: string } }>(`${base}/:id`, async (req) => {
    allow(req, "rule:read");
    const found = await latest(d.db, req.params.id);
    if (!found) throw new GovernanceError(404, "PATHWAY_NOT_FOUND", "This pathway was not found.");
    return found;
  });
  app.post<{ Body: { content: AuthoredPathway } }>(base, schema(), async (req) => {
    const user = allow(req, "rule:author");
    const content = checked(req.body.content);
    return d.db.tx(async (q) => {
      await q.query("SELECT pg_advisory_xact_lock(860007)");
      const stem = `VTX-${content.name.normalize("NFKD").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "PATHWAY"}`;
      let id = stem;
      for (let n = 2; pathwayFor(id) || await latest(q, id); n++) id = `${stem}-${n}`;
      return store(q, user, id, 1, content);
    });
  });
  app.post<{ Params: { id: string }; Body: { content: AuthoredPathway; openedVersion: number } }>(`${base}/:id/save`, schema({ openedVersion: { type: "integer" } }), async (req) => {
    const user = allow(req, "rule:author");
    const content = checked(req.body.content);
    return d.db.tx(async (q) => {
      await q.query("SELECT pg_advisory_xact_lock(860007)");
      const old = await latest(q, req.params.id);
      if (!old) throw new GovernanceError(404, "PATHWAY_NOT_FOUND", "This pathway was not found.");
      if (old.version !== req.body.openedVersion) throw new GovernanceError(409, "CHANGED_SINCE_OPENED", "Someone else saved this pathway after you opened it. Open the latest version and make your change there.");
      if (canonicalSha256(content) === canonicalSha256(old.content)) throw new GovernanceError(422, "NOTHING_CHANGED", "Nothing has changed, so there is nothing to save.");
      return store(q, user, old.id, old.version + 1, content);
    });
  });
}
