# VTX Platform

Monorepo for the VTX coordination platform (Verada Health Ltd). Tenant 1: Verada Clinics Ltd.

Class IIa SaMD under development (IEC 62304 Class B, DCB0129). Not for clinical use.

## Layout
```
apps/api          Fastify API. Verifies every signed rule at start-up (fail closed).
apps/portal       Staff portal (React + Vite), plain Verada design (docs/adr/0009).
packages/rules-core  Canonical hash, editor normaliser, envelope integrity check.
packages/governance  Roles, audit log, rule versions, CSO sign-off, signed Git releases, production runtime, rollback (MOD-10).
packages/contracts   Shared types: patient escalation plan (MOD-01) <-> rules runtime (MOD-02), EHR adapter.
packages/mod-01-mdt  Team directory, role queues, escalation plans, alert routing, the Tuesday MDT lock and the MDT board (MOD-01).
packages/mod-02-pathways  Pathway runtime, data-quality gate and synthetic safety cases (MOD-02).
packages/ui       Design tokens (Verada colours and fonts, reserved clinical status colours).
rules/released    CSO-signed .vtx.json envelopes. Read-only; CSO code-owner review.
rules/drafts      Unsigned candidate graphs. Never loaded by the runtime.
docs/adr          Architecture decisions.
```

## Run
```
corepack enable          # once, gives you pnpm
pnpm install
pnpm build
pnpm test
pnpm verify:rules        # checks the signed hashes
pnpm --filter @vtx/api dev      # API on :3000
pnpm --filter @vtx/portal dev   # portal on :5173
```
Pathway library and configurator: http://localhost:5173/#/pathways. Sign in as Dr S. Banerjee (Pathway Author) to save, test and submit a draft. Without signing in it only tries out the unsigned candidates.
`pnpm --filter @vtx/portal build:preview` builds it as a stand-alone page.

Node 22 or later.

### Try the CSO sign-off (synthetic data)
Run `pnpm build`, then the API and the portal in two terminals, and open http://localhost:5173 (use `localhost`, not 127.0.0.1: security keys are tied to the name).
1. Sign in as Demo Platform Admin, open Enrolment codes, issue a code for Dr R. Patel, copy it and sign out.
2. Sign in as Dr R. Patel, open Security keys and enrol with the code (fingerprint, face, PIN or USB key).
3. Open CSO review queue, choose DEMO-SLEEP-OHS-GATE v2.9.1, read the comparison, link a hazard, say what you checked and sign.

The signed release is committed and tagged in `.vtx-dev/release-repo`, not in this repository. Delete `.vtx-dev/` to start again.
The API needs `git` and `ssh-keygen` on the path (Git for Windows and macOS include both).

### Try a live swap and rollback (synthetic data)
Do the sign-off above, but first open Production rules as Dr R. Patel and choose "Run a made-up patient" four times. The first patient gets "Routine".
1. After signing v2.9.1, run the same four again. The first patient now gets "Track 1", without a restart.
2. Choose "Roll back to v2.9.0", give a reason and use the security key. The next patient is evaluated with v2.9.0.

The signed Virtual Ward and Sleep rules show as blocked. That is intended: see the known defects below and `docs/adr/0008-production-runtime-and-rollback.md`.
`node apps/api/scripts/bench-runtime.mjs` times the runtime after a build.

### Put VTX on Vercel
Import the GitHub repository in Vercel and press Deploy. `vercel.json` holds every setting. Vercel then rebuilds after each push to `main`.
It is the whole portal with made-up patients, staff and example pathways. There is no server: the API, rules engine and database run in the page (`apps/portal/demo`), and each visitor's changes stay in their own browser. Never enter real patient information. To start again, clear the site's data in the browser. Live use needs the real API, a database and staff sign-in.
To see the same thing locally: `pnpm --filter @vtx/portal build:demo`, then serve `apps/portal/dist-demo`.

### Write a pathway, or upload one from Excel (synthetic data)
1. Sign in as Dr S. Banerjee, open Pathways and press New pathway. Start blank, from an Excel or JSON file, or from a copy of Virtual Ward.
2. Work through the tabs. "What is left" lists what is still to do. Save draft keeps every version.
3. On the Rules tab, Upload checks a file before it replaces anything, and Download gives Excel or JSON. See `docs/adr/0012-pathways-written-by-clinicians.md`.
4. When nothing is left to do, send it from the Pathway tab. Another person, the CSO, opens it in the review queue, then signs or returns it.

### Try the patient check-in builder (synthetic data)
1. Sign in as Dr S. Banerjee and open Pathways, then "Open the Virtual Ward check-in". The wording and alerts are placeholders.
2. Choose "Try it as the patient". The diagram shows the route, and at the end you see what the care team gets.
3. The gear opens a box's settings and the bin deletes it. Drag from a dot to another box to join them. Click a line to set its severity. See `docs/adr/0010-patient-check-in.md`.

### Try the MDT queues (synthetic data)
Start the API and the portal as above. If you have run VTX before, delete `.vtx-dev/` first.
1. Sign in as Demo MDT Coordinator. "Needs someone to step in" shows work with no cover.
2. Sign out, sign in as Demo Prescribing Pharmacist and choose "On duty for 8 hours". The waiting medicines review arrives. Accept and complete it.
3. As the coordinator, open Team directory to add people and record register checks.

### Try a patient escalation plan (synthetic data)
1. Sign in as Demo Virtual Ward Doctor and open Escalation plans. SYN-0006 has its own thresholds.
2. Under "Try a made-up reading", send SpO2 90, then 87. The first is amber for this patient and goes to the hub nurse; the second is red and goes to the doctor.
3. Open My queue to see each alert with its reading, thresholds, plan version and contacts.

### Try the sleep MDT (synthetic data)
1. Sign in as Demo Sleep Physician A and open Sleep MDT. Last Tuesday's locked list has four cases to decide, the urgent one first.
2. Open SYN-0015 and agree with Track 3. Open SYN-0013, choose another track and give a reason.
3. Open SYN-0016. The rule holds it because PHQ-4 is not known. Change the assessment, enter 3, and it recommends a track.
4. Sign in as Demo Phlebotomist. Open the hold for SYN-0011 in My queue and record ferritin 120 and venous bicarbonate 29. The task closes, and the case says not to wait for the meeting.

### Settings
| Variable | Meaning |
|---|---|
| DATABASE_URL | PostgreSQL 14+ connection. Unset: an embedded database in `.vtx-dev/db`. |
| VTX_RP_ID, VTX_ORIGIN | Host name and full address of the portal, for security keys. |
| VTX_RELEASE_REPO_DIR, VTX_RELEASE_REMOTE | Dedicated release clone with its own signing key, and the remote to push to. No remote: nothing is pushed. |
| VTX_TEST_DATABASE_URL | Runs the governance API tests on this PostgreSQL database. **It is wiped.** |
| VTX_TEST_DATABASE_URL_MDT | The same for the MDT API tests. Use a different database, because the two run at the same time. **It is wiped.** |
| VTX_TEST_DATABASE_URL_RUNTIME | The same for the production runtime tests. Use a third database. **It is wiped.** |

The API refuses `NODE_ENV=production` until staff SSO replaces the sign-in stub.

## Known clinical defects in the signed rules (tests mark them `it.fails`)
- **S1** In both signed graphs, decision tables drop their inputs (`passThrough` is false), so later stages never see the data. VW EWS v1.0 returns GREEN_STABLE for SpO2 92 or RR 28; Sleep v2.9.1 never reaches Stage 2 or 3. Candidates with the fix are in `rules/drafts/` and need simulator runs and CSO sign-off. The production runtime blocks both signed versions.
- **F1** Missing telemetry is evaluated as GREEN_STABLE (HAZ-VTX-006). Open in both.
