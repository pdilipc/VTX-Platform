/**
 * Pathways a clinician writes (MOD-02, session 6). Every save is a new version, and the database refuses changes to old ones.
 * A finished one is sent to the CSO as a rule version that carries the whole pathway, so the signature covers every part
 * of it. While the CSO has it, it cannot be edited.
 */
import { ZenEngine } from "@gorules/zen-engine";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  appendAudit, compareVersions, GovernanceError, listVersions, recordVerification, requirePermission, RULE_OWNER_ORG, saveDraft, submitForReview,
  type Db, type Permission, type Queryable, type RuleVersion,
} from "@vtx/governance";
import {
  authoredProblems, authoredShapeProblem, bandsUsed, definitionOf, examplePathways, pathwayFor, RETIRED_EXAMPLES, runSafetyCases, splitPathway, type AuthoredPathway,
} from "@vtx/mod-02-pathways";
import { canonicalSha256, graphHash, normaliseJdmGraph } from "@vtx/rules-core";
import type { Session } from "./auth.js";
import { cellCheck } from "./cell-check.js";

interface Stored { id: string; version: number; content: AuthoredPathway; savedBy: { name: string }; savedAt: string }
/** Where the newest version that went to the CSO stands. `same`: the saved draft is exactly that version. */
export interface SentForReview {
  semanticVersion: string; state: "WITH_CSO" | "RETURNED" | "SIGNED" | "STOPPED"; same: boolean; at: string | null;
  /** The version patients can be assessed with now, if there is one. */
  live: string | null;
  feedback: { notes: string; returnedBy: { name: string }; returnedAt: string } | null;
}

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
  const engine = new ZenEngine();
  const allow = (req: FastifyRequest, p: Permission) => {
    const { user } = d.sessionOf(req);
    requirePermission(user, p);
    if (!user.orgIds.includes(RULE_OWNER_ORG)) throw new GovernanceError(404, "PATHWAY_NOT_FOUND", "This pathway was not found.");
    return user;
  };
  const latest = async (q: Queryable, id: string) =>
    (await q.query<Stored>(`SELECT ${COLUMNS} FROM authored_pathways WHERE pathway_id = $1 ORDER BY version DESC LIMIT 1`, [id]))[0];
  /** Every version of written pathways that was prepared for the CSO, newest first. */
  const sent = async (q: Queryable, id?: string) => (await listVersions(q, ["DRAFT", "VERIFIED", "PENDING_CSO_REVIEW", "APPROVED_ACTIVE", "SUPERSEDED"]))
    .filter((v) => v.pathwayContent && (!id || v.ruleId === id)).sort((a, b) => compareVersions(b.semanticVersion, a.semanticVersion));
  const sameAs = (v: RuleVersion, p: AuthoredPathway) => { const { graph, content } = splitPathway(p); return graphHash(graph) === v.jdmSha256 && canonicalSha256(content) === v.pathwaySha256; };
  const withReview = async (q: Queryable, list: Stored[], id?: string): Promise<(Stored & { review: SentForReview | null })[]> => {
    const versions = await sent(q, id);
    const notes = versions.length ? await q.query<NonNullable<SentForReview["feedback"]> & { ref: string }>(`SELECT DISTINCT ON (rule_id, semantic_version) rule_id || '@' || semantic_version AS ref,
      notes, returned_by AS "returnedBy", returned_at AS "returnedAt" FROM review_feedback ORDER BY rule_id, semantic_version, returned_at DESC`) : [];
    return list.map((p) => {
      const mine = versions.filter((v) => v.ruleId === p.id);
      const feedbackOn = (v: RuleVersion) => { const f = notes.find((n) => n.ref === `${v.ruleId}@${v.semanticVersion}`); return f ? { notes: f.notes, returnedBy: f.returnedBy, returnedAt: f.returnedAt } : null; };
      // A draft nobody has returned never reached the CSO: sending it stopped part way.
      const v = mine.find((x) => (x.status !== "DRAFT" && x.status !== "VERIFIED") || feedbackOn(x));
      if (!v) return { ...p, review: null };
      const state = v.status === "PENDING_CSO_REVIEW" ? "WITH_CSO" : v.status === "APPROVED_ACTIVE" ? "SIGNED" : v.status === "SUPERSEDED" ? "STOPPED" : "RETURNED";
      return { ...p, review: { semanticVersion: v.semanticVersion, state, same: sameAs(v, p.content), at: v.csoApproval?.signedAtUtc ?? v.submittedAtUtc,
        live: mine.find((x) => x.status === "APPROVED_ACTIVE")?.semanticVersion ?? null, feedback: state === "RETURNED" ? feedbackOn(v) : null } };
    });
  };
  const one = async (q: Queryable, id: string) => {
    const found = await latest(q, id);
    if (!found) throw new GovernanceError(404, "PATHWAY_NOT_FOUND", "This pathway was not found.");
    return (await withReview(q, [found], id))[0]!;
  };
  const notWithCso = async (q: Queryable, id: string) => {
    if ((await sent(q, id)).some((v) => v.status === "PENDING_CSO_REVIEW")) throw new GovernanceError(409, "WITH_THE_CSO", "The Clinical Safety Officer is reviewing this pathway, so it cannot change until they sign it or return it.");
  };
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
    const all = await d.db.query<Stored>(`SELECT DISTINCT ON (pathway_id) ${COLUMNS} FROM authored_pathways ORDER BY pathway_id, version DESC`);
    return withReview(d.db, all.filter((p) => p.version > 1 || !RETIRED_EXAMPLES.includes(p.id)));
  });
  app.get<{ Params: { id: string } }>(`${base}/:id`, async (req) => {
    allow(req, "rule:read");
    return one(d.db, req.params.id);
  });
  app.post<{ Body: { content: AuthoredPathway } }>(base, schema(), async (req) => {
    const user = allow(req, "rule:author");
    const content = checked(req.body.content);
    return d.db.tx(async (q) => {
      await q.query("SELECT pg_advisory_xact_lock(860007)");
      const stem = `VTX-${content.name.normalize("NFKD").toUpperCase().replace(/[^A-Z0-9]+/g, "-").slice(0, 41).replace(/^-|-$/g, "").slice(0, 40).replace(/-$/, "") || "PATHWAY"}`;
      let id = stem;
      for (let n = 2; pathwayFor(id) || await latest(q, id); n++) id = `${stem}-${n}`;
      return { ...await store(q, user, id, 1, content), review: null };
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
      await notWithCso(q, old.id);
      if (canonicalSha256(content) === canonicalSha256(old.content)) throw new GovernanceError(422, "NOTHING_CHANGED", "Nothing has changed, so there is nothing to save.");
      return (await withReview(q, [await store(q, user, old.id, old.version + 1, content)], old.id))[0];
    });
  });

  /**
   * Sends the saved pathway to the CSO. Everything is checked again here and the safety tests run here, so nothing the
   * browser says is taken on trust. A returned version keeps its number. After a signed one the next minor version starts.
   */
  app.post<{ Params: { id: string }; Body: { openedVersion: number; hazardLogId: string; safetyRationale: string; changeSummary: string } }>(`${base}/:id/submit`, { schema: { body: {
    type: "object", required: ["openedVersion", "hazardLogId", "safetyRationale", "changeSummary"],
    properties: { openedVersion: { type: "integer" }, hazardLogId: { type: "string", maxLength: 20 }, safetyRationale: { type: "string", maxLength: 4000 }, changeSummary: { type: "string", maxLength: 2000 } },
  } } }, async (req) => {
    const user = allow(req, "rule:submit");
    const { openedVersion, hazardLogId, safetyRationale, changeSummary } = req.body;
    const p = await latest(d.db, req.params.id);
    if (!p) throw new GovernanceError(404, "PATHWAY_NOT_FOUND", "This pathway was not found.");
    if (p.version !== openedVersion) throw new GovernanceError(409, "CHANGED_SINCE_OPENED", "Someone else saved this pathway after you opened it. Open the latest version and check it before you send it.");
    await notWithCso(d.db, p.id);
    const versions = await sent(d.db, p.id);
    const live = versions.find((v) => v.status === "APPROVED_ACTIVE");
    if (live && sameAs(live, p.content)) throw new GovernanceError(422, "NOTHING_CHANGED", `Nothing has changed since v${live.semanticVersion} was signed.`);
    if (safetyRationale.trim().length < 15) throw new GovernanceError(422, "RATIONALE_REQUIRED", "Say why this pathway is safe, in at least 15 characters.");

    const pathway = definitionOf(p.id, p.content);
    const { graph, content } = splitPathway(p.content);
    const left = authoredProblems(p.id, p.content, await bandsUsed(engine, graph, pathway.patients[0]!.input, pathway), cellCheck);
    if (left.length) throw new GovernanceError(422, "PATHWAY_NOT_FINISHED", `This pathway is not finished. ${left[0]!.message}${left.length > 1 ? ` There ${left.length === 2 ? "is 1 more thing" : `are ${left.length - 1} more things`} to do.` : ""}`);
    const { rows, testSuiteId, totalCases, passedCases, simulatorReportHash, verifiedAtUtc, jdmGraphSha256 } = await runSafetyCases(engine, pathway, graph);
    if (passedCases < totalCases) throw new GovernanceError(422, "TESTS_FAILED", `${totalCases - passedCases} of ${totalCases} safety tests failed, so it was not sent. The first is "${rows.find((r) => !r.passed)!.name}".`);

    const open = versions.find((v) => v.status === "DRAFT" || v.status === "VERIFIED");
    const [major, minor] = (versions[0]?.semanticVersion ?? "1.0.0").split(".").map(Number);
    const semanticVersion = open?.semanticVersion ?? (versions.length ? `${major}.${minor! + 1}.0` : "1.0.0");
    const savers = await d.db.query<{ r: string }>("SELECT DISTINCT saved_by->>'registration' AS r FROM authored_pathways WHERE pathway_id = $1", [p.id]);
    const draft = await saveDraft(d.db, user, {
      ruleId: p.id, semanticVersion, changeSummary: versions.length ? changeSummary : "First version of this pathway.", jdmGraph: graph,
      pathwayContent: content as unknown as Record<string, unknown>, contributors: savers.map((s) => s.r), expectedSha256: open?.jdmSha256 ?? null,
    });
    await recordVerification(d.db, p.id, semanticVersion, { testSuiteId, totalCases, passedCases, simulatorReportHash, verifiedAtUtc, jdmGraphSha256, pathwaySha256: draft.pathwaySha256 });
    await submitForReview(d.db, user, p.id, semanticVersion, hazardLogId, safetyRationale);
    return one(d.db, p.id);
  });
}
