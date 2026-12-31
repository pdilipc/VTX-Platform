/**
 * Clinical behaviour of the Virtual Ward EWS and Sleep graphs under @gorules/zen-engine.
 *
 * The same expectations run against the signed release and the unsigned candidate.
 * Where the signed release is known to be wrong, the case is marked `it.fails`
 * with its defect id, so CI stays green but the defect stays visible. When a
 * fixed version is signed, swap it in and delete the `fails` marks.
 *
 * S1  Decision tables drop their input (passThrough false), so later stages
 *     never see telemetry / vitals. Every VW patient comes out GREEN_STABLE.
 * F1  Missing telemetry is evaluated as GREEN_STABLE (HAZ-VTX-006).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ZenEngine } from "@gorules/zen-engine";
import type { VtxRuleEnvelope, JdmGraph } from "../src/index.js";

const read = <T>(rel: string) => JSON.parse(readFileSync(fileURLToPath(new URL(rel, import.meta.url)), "utf8")) as T;
const engine = new ZenEngine();
const runner = (g: JdmGraph) => {
  const d = engine.createDecision(g as never);
  return async (input: Record<string, unknown>) => (await d.evaluate(input)).result as Record<string, any>;
};

const graphs = {
  vw: {
    released: read<VtxRuleEnvelope>("../../../rules/released/vtx-virtual-ward-ews-v1.0.vtx.json").jdmGraph,
    candidate: read<JdmGraph>("../../../rules/drafts/vtx-virtual-ward-ews-v1.0.1-candidate.jdm.json"),
  },
  sleep: {
    released: read<VtxRuleEnvelope>("../../../rules/released/vtx-sleep-pathway-v2.9.1.vtx.json").jdmGraph,
    candidate: read<JdmGraph>("../../../rules/drafts/vtx-sleep-pathway-v2.9.2-candidate.jdm.json"),
  },
};

const plan = (spo2Red: number, rrAmber = 22) => ({ hasCustomThresholds: true, customThresholds: { spo2Red, rrAmber } });
const vitals = (spo2: number | null, rr: number | null, hr: number | null) => ({ telemetry: { spo2, rr, hr } });

for (const which of ["released", "candidate"] as const) {
  const run = runner(graphs.vw[which]);
  const s1 = which === "released"; // known defect S1 applies to the signed release only
  const t = (defect: boolean) => (defect ? it.fails : it);

  describe(`VW EWS ${which === "released" ? "v1.0 (signed)" : "v1.0.1 candidate"}`, () => {
    t(s1)("SpO2 92 at the default threshold is RED", async () => {
      expect((await run(vitals(92, 16, 80))).alert.tier).toBe("RED_ALERT");
    });
    t(s1)("RR 28 is RED", async () => {
      expect((await run(vitals(97, 28, 80))).alert.tier).toBe("RED_ALERT");
    });
    t(s1)("SpO2 93 is AMBER", async () => {
      expect((await run(vitals(93, 16, 80))).alert.tier).toBe("AMBER_ALERT");
    });
    t(s1)("HR 130 is AMBER", async () => {
      expect((await run(vitals(97, 16, 130))).alert.tier).toBe("AMBER_ALERT");
    });
    it("normal observations are GREEN", async () => {
      expect((await run(vitals(97, 16, 80))).alert.tier).toBe("GREEN_STABLE");
    });

    // Patient-level escalation plan from the MOD-01 care plan (FR-36, US-14 boundaries)
    for (const v of [86, 88, 94]) {
      t(s1)(`patient plan: accepts SpO2 Red ${v}`, async () => {
        const r = await run({ patient: plan(v), ...vitals(97, 16, 80) });
        expect(r.governance.guardrailStatus).toBe("CUSTOM_WITHIN_CSO_ENVELOPE");
        expect(r.effective.spo2Red).toBe(v);
      });
    }
    for (const v of [80, 85, 95]) {
      t(s1)(`patient plan: blocks SpO2 Red ${v}, escalates to MD, falls back to 92`, async () => {
        const r = await run({ patient: plan(v), ...vitals(97, 16, 80) });
        expect(r.governance.guardrailStatus).toBe("OUT_OF_BOUNDS_BLOCKED_ESCALATE_MD");
        expect(r.effective.spo2Red).toBe(92);
      });
    }
    t(s1)("patient plan: COPD patient with SpO2 Red 88 at SpO2 90 is AMBER, not RED", async () => {
      expect((await run({ patient: plan(88), ...vitals(90, 16, 80) })).alert.tier).toBe("AMBER_ALERT");
    });

    // F1 / HAZ-VTX-006: open in both until a data-quality gate is designed and signed
    it.fails("F1: all vitals null must not be GREEN_STABLE", async () => {
      expect((await run(vitals(null, null, null))).alert.tier).not.toBe("GREEN_STABLE");
    });
    it.fails("F1: absent telemetry must not be GREEN_STABLE", async () => {
      expect((await run({})).alert.tier).not.toBe("GREEN_STABLE");
    });
  });
}

const sleepBase = {
  patient: { age: 55, isGroup2Driver: false },
  scores: { ess: 10, stopBang: 4, phq4: 2, rbd1q: 0, isi: 8, nose: 10 },
  symptoms: { drowsyDriving: false },
  flags: { cataplexyOrIh: false },
  vitals: { bmi: 29, awakeSpo2: 97 },
  history: { copd: false },
  labs: { venousHco3: 24, ferritin: 100 },
  diagnostics: { ahi: 12 },
  intake: { channel: "Ch 1: gp.verada.clinic" },
  episode: { isStable: false },
};

for (const which of ["released", "candidate"] as const) {
  const run = runner(graphs.sleep[which]);
  const t = which === "released" ? it.fails : it;
  describe(`Sleep ${which === "released" ? "v2.9.1 (signed)" : "v2.9.2 candidate"}`, () => {
    t("awake SpO2 90 with HCO3- 29.5 escalates to Track 1, no unsupervised APAP", async () => {
      const r = await run({ ...sleepBase, vitals: { bmi: 41, awakeSpo2: 90 }, labs: { venousHco3: 29.5, ferritin: 100 } });
      expect(r.safety.ohsEscalation).toBe(true);
      expect(r.mdt.assignedTrack).toBe("Track 1: Urgent");
    });
    t("drowsy driving raises a same-day red flag and DVLA stop in the output", async () => {
      const r = await run({ ...sleepBase, symptoms: { drowsyDriving: true } });
      expect(r.triage.sameDayRedFlag).toBe(true);
      expect(r.triage.dvlaStopDriving).toBe(true);
      expect(r.mdt.assignedTrack).toBe("Track 1: Urgent");
    });
    it("a stable Ch 1 patient exits to Verada GP", async () => {
      const r = await run({ ...sleepBase, episode: { isStable: true } });
      expect(r.exit.destination).toBe("Verada GP Return (gp.verada.clinic)");
    });
  });
}
