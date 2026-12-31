# VTX Platform

Monorepo for the VTX coordination platform (Verada Health Ltd). Tenant 1: Verada Clinics Ltd.

Class IIa SaMD under development (IEC 62304 Class B, DCB0129). Not for clinical use.

## Layout
```
apps/api          Fastify API. Verifies every signed rule at start-up (fail closed).
apps/portal       Staff portal (React + Vite), Verada plum palette.
packages/rules-core  Canonical hash, editor normaliser, envelope integrity check.
packages/governance  Roles, audit log, rule versions, CSO sign-off, signed Git releases (MOD-10).
packages/contracts   Shared types: patient escalation plan (MOD-01) <-> rules runtime (MOD-02), EHR adapter.
packages/mod-01-mdt  Team directory, register checks, role queues and routing (MOD-01).
packages/mod-02-pathways  Pathway runtime, data-quality gate and synthetic safety cases (MOD-02).
packages/ui       Design tokens (plum palette, reserved clinical status colours).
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
Pathway configurator: http://localhost:5173/#/pathways (works without the API or signing in).
`pnpm --filter @vtx/portal build:preview` builds it as a stand-alone page.

Node 22 or later.

### Try the CSO sign-off (synthetic data)
Run `pnpm build`, then the API and the portal in two terminals, and open http://localhost:5173 (use `localhost`, not 127.0.0.1: security keys are tied to the name).
1. Sign in as Demo Platform Admin, open Enrolment codes, issue a code for Dr R. Patel, copy it and sign out.
2. Sign in as Dr R. Patel, open Security keys and enrol with the code (fingerprint, face, PIN or USB key).
3. Open CSO review queue, choose DEMO-SLEEP-OHS-GATE v2.9.1, read the comparison, write an attestation and sign.

The signed release is committed and tagged in `.vtx-dev/release-repo`, not in this repository. Delete `.vtx-dev/` to start again.
The API needs `git` and `ssh-keygen` on the path (Git for Windows and macOS include both).

### Try the MDT queues (synthetic data)
Start the API and the portal as above. If you have run VTX before, delete `.vtx-dev/` first.
1. Sign in as Demo MDT Coordinator. "Needs someone to step in" shows work with no cover.
2. Sign out, sign in as Demo Prescribing Pharmacist and choose "On duty for 8 hours". The waiting medicines review arrives. Accept and complete it.
3. As the coordinator, open Team directory to add people and record register checks.

### Settings
| Variable | Meaning |
|---|---|
| DATABASE_URL | PostgreSQL 14+ connection. Unset: an embedded database in `.vtx-dev/db`. |
| VTX_RP_ID, VTX_ORIGIN | Host name and full address of the portal, for security keys. |
| VTX_RELEASE_REPO_DIR, VTX_RELEASE_REMOTE | Dedicated release clone with its own signing key, and the remote to push to. No remote: nothing is pushed. |
| VTX_TEST_DATABASE_URL | Runs the governance API tests on this PostgreSQL database. **It is wiped.** |
| VTX_TEST_DATABASE_URL_MDT | The same for the MDT API tests. Use a different database, because the two run at the same time. **It is wiped.** |

The API refuses `NODE_ENV=production` until staff SSO replaces the sign-in stub.

## Known clinical defects in the signed rules (tests mark them `it.fails`)
- **S1** In both signed graphs, decision tables drop their inputs (`passThrough` is false), so later stages never see the data. VW EWS v1.0 returns GREEN_STABLE for SpO2 92 or RR 28; Sleep v2.9.1 never reaches Stage 2 or 3. Candidates with the fix are in `rules/drafts/` and need simulator runs and CSO sign-off.
- **F1** Missing telemetry is evaluated as GREEN_STABLE (HAZ-VTX-006). Open in both.
