# ADR 0022: Administration and connections

Date: 1 January 2027. Status: accepted for the MVP, sample data only.

## Decision
- A new permission, `admin:manage`, belongs to the Platform Admin role. It opens People and access, Devices and Connections. It opens no clinical screen, and no clinical role holds it.
- Each connection is a row in a fixed catalogue: devices, therapy devices, AI scribes, decision support and NHS systems. Its steps are stored in `mdt_connection_events`, which can only be added to.
- The steps are details, samples, safety officer, approved. New details start again. Nobody approves a connection they worked on.
- Every message goes through one check, `checkMessage`. It accepts what is possible and holds the rest with a reason: unknown patient, wrong time, wrong unit, impossible value, unexpected field, missing version, or a scribe note that is not a draft. It never corrects a value.
- No live link exists. An approval is a record only. There is no address or key field: keys will live in the server's secret store.
- Samples are made up. They do not claim to be a maker's format, and the ranges are what is possible, not alert limits.
- Devices raise alerts only through VTX's signed rules. Therapy reports raise no alert. Advice changes no rule.

## Consequences
- The catalogue sits in MOD-01 for now. It moves to MOD-09 (interoperability) when the first live link is built, and the readings go to MOD-05.
- People and access is read-only until Keycloak. Last sign-in comes from the audit ledger.
- Verada Health staff act on one tenant, Verada Clinics Ltd. A second tenant needs a tenant picker.
