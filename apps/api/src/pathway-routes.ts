/**
 * Pathway library, drafts, server-side safety tests and submission (FR-06 to FR-21).
 * The browser sends the graph and words only. Author, version number, guardrail
 * limits and test results always come from the server.
 */
import { ZenEngine } from "@gorules/zen-engine";
import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  compareVersions, evidenceProblem, getVersion, GovernanceError, HAZARDS, listVersions, liveVersion, recordVerification, requirePermission, saveDraft, submitForReview,
  type Db, type Permission, type RuleVersion, type StaffUser,
} from "@vtx/governance";
import { graphProblem, pathwayFor, runSafetyCases, unconnectedSteps, type SafetyReport } from "@vtx/mod-02-pathways";
import { normalisedGraphHash, normaliseJdmGraph, type JdmGraph } from "@vtx/rules-core";
import type { Session } from "./auth.js";

type Ref = { ruleId: string; version: string };
const text = (max: number) => ({ type: "string", maxLength: max });
const body = (properties: Record<string, unknown>) => ({ schema: { body: { type: "object", required: Object.keys(properties), properties } } });
const editable = (v: RuleVersion) => v.status === "DRAFT" || v.status === "VERIFIED";

export function registerPathwayRoutes(app: FastifyInstance, d: { db: Db; sessionOf: (r: FastifyRequest) => Session }) {
  const base = "/api/v1/pathways";
  const one = `${base}/:ruleId/versions/:version`;
  const engine = new ZenEngine();

  const allow = (req: FastifyRequest, p: Permission): StaffUser => {
    const { user } = d.sessionOf(req);
    requirePermission(user, p);
    return user;
  };
  /** 404 outside the owning organisation, so its rules are not revealed. */
  const open = async (user: StaffUser, { ruleId, version }: Ref) => {
    const v = await getVersion(d.db, ruleId, version);
    if (!user.orgIds.includes(v.ownerOrg)) throw new GovernanceError(404, "RULE_NOT_FOUND", `${ruleId} v${version} was not found.`);
    return v;
  };
  const suiteFor = (ruleId: string) => {
    const p = pathwayFor(ruleId);
    if (!p) throw new GovernanceError(422, "NO_SAFETY_SUITE", "This rule has no safety tests in the configurator, so it cannot be edited here.");
    return p;
  };

  const summary = (v: RuleVersion) => ({
    ruleId: v.ruleId, semanticVersion: v.semanticVersion, status: v.status, name: pathwayFor(v.ruleId)?.name ?? null,
    authoredBy: v.authoredBy, authoredAtUtc: v.authoredAtUtc, changeSummary: v.changeSummary, hazardLogId: v.hazardLogId,
    jdmGraphSha256: v.jdmSha256, verification: v.verification, evidenceProblem: evidenceProblem(v),
  });

  app.get(base, async (req) => {
    const user = allow(req, "rule:read");
    const rows = await listVersions(d.db, ["DRAFT", "VERIFIED", "PENDING_CSO_REVIEW", "APPROVED_ACTIVE", "SUPERSEDED"]);
    return rows.filter((v) => user.orgIds.includes(v.ownerOrg) && !v.pathwayContent) // written pathways have their own list
      .sort((a, b) => a.ruleId.localeCompare(b.ruleId) || compareVersions(b.semanticVersion, a.semanticVersion)).map(summary);
  });
  app.get(`${base}/hazards`, async (req) => { allow(req, "rule:read"); return HAZARDS.map(({ id, situation }) => ({ id, situation })); });

  app.get<{ Params: Ref }>(one, async (req) => {
    const user = allow(req, "rule:read");
    const v = await open(user, req.params);
    const live = await liveVersion(d.db, v.ruleId);
    const feedback = await d.db.query<{ notes: string; returnedBy: { name: string }; returnedAt: string }>(
      `SELECT notes, returned_by AS "returnedBy", returned_at AS "returnedAt" FROM review_feedback WHERE rule_id = $1 AND semantic_version = $2 ORDER BY returned_at DESC`, [v.ruleId, v.semanticVersion]);
    return {
      ...summary(v), jdmGraph: v.jdmGraph, feedback, safetyRationale: v.safetyRationale,
      live: live && live.semanticVersion !== v.semanticVersion ? { semanticVersion: live.semanticVersion, jdmGraph: live.jdmGraph } : null,
    };
  });

  /** Saves over an open draft. From any locked version it starts the next one, and the locked version is not touched (US-04). */
  app.post<{ Params: Ref; Body: { jdmGraph: JdmGraph; changeSummary: string; openedSha256: string } }>(`${one}/save`,
    body({ jdmGraph: { type: "object" }, changeSummary: text(2000), openedSha256: text(100) }), async (req) => {
      const user = allow(req, "rule:author");
      const from = await open(user, req.params);
      suiteFor(from.ruleId);
      const problem = graphProblem(req.body.jdmGraph);
      if (problem) throw new GovernanceError(422, "GRAPH_NOT_ALLOWED", problem);
      // Without the editor's default fields an unchanged rule keeps its hash (finding R1).
      const jdmGraph = normaliseJdmGraph(req.body.jdmGraph);
      let semanticVersion = from.semanticVersion;
      let expectedSha256: string | null = req.body.openedSha256;
      if (!editable(from)) {
        if (normalisedGraphHash(from.jdmGraph) === normalisedGraphHash(jdmGraph)) throw new GovernanceError(422, "NOTHING_CHANGED", "Nothing has changed, so there is nothing to save.");
        const all = (await listVersions(d.db, ["DRAFT", "VERIFIED", "PENDING_CSO_REVIEW", "APPROVED_ACTIVE", "SUPERSEDED"])).filter((v) => v.ruleId === from.ruleId);
        const [major, minor, patch] = all.map((v) => v.semanticVersion).sort(compareVersions).at(-1)!.split(".").map(Number);
        semanticVersion = `${major}.${minor}.${patch! + 1}`;
        expectedSha256 = null;
      }
      return summary(await saveDraft(d.db, user, {
        ruleId: from.ruleId, semanticVersion, changeSummary: req.body.changeSummary, jdmGraph, guardrailEnvelope: from.guardrailEnvelope, expectedSha256,
      }));
    });

  /** Runs the suite here, on the stored graph. No result is accepted from the browser. */
  app.post<{ Params: Ref }>(`${one}/verify`, async (req): Promise<SafetyReport & { status: string }> => {
    const v = await open(allow(req, "rule:author"), req.params);
    const report = await runSafetyCases(engine, suiteFor(v.ruleId), v.jdmGraph);
    const { testSuiteId, totalCases, passedCases, simulatorReportHash, verifiedAtUtc, jdmGraphSha256 } = report;
    await recordVerification(d.db, v.ruleId, v.semanticVersion, { testSuiteId, totalCases, passedCases, simulatorReportHash, verifiedAtUtc, jdmGraphSha256 });
    return { ...report, status: (await getVersion(d.db, v.ruleId, v.semanticVersion)).status };
  });

  app.post<{ Params: Ref; Body: { hazardLogId: string; safetyRationale: string } }>(`${one}/submit`, body({ hazardLogId: text(20), safetyRationale: text(4000) }), async (req) => {
    const user = allow(req, "rule:submit");
    const v = await open(user, req.params);
    suiteFor(v.ruleId);
    const loose = unconnectedSteps(v.jdmGraph);
    if (loose.length) throw new GovernanceError(422, "STEPS_NOT_CONNECTED", `Connect or remove these steps first, because they do not affect any patient: ${loose.join(", ")}.`);
    return summary(await submitForReview(d.db, user, v.ruleId, v.semanticVersion, req.body.hazardLogId, req.body.safetyRationale));
  });
}
