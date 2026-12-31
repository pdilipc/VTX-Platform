import { useEffect, useState } from "react";

type Released = { ruleId: string; semanticVersion: string; sha256: string };

/** Placeholder shell. MOD-10 and MOD-02 build the real screens from the UI mockups v1.4. */
export function App() {
  const [rules, setRules] = useState<Released[] | null>(null);
  useEffect(() => { fetch("/api/v1/rules/released").then((r) => r.json()).then(setRules).catch(() => setRules([])); }, []);
  return (
    <main style={{ fontFamily: "system-ui", background: "var(--vtx-plum-25)", minHeight: "100vh", margin: 0 }}>
      <header style={{ background: "var(--vtx-plum-900)", color: "white", padding: "12px 24px" }}>VTX · Clinical governance</header>
      <section style={{ padding: 24 }}>
        <h1 style={{ color: "var(--vtx-plum-900)", fontSize: 20 }}>Released rules</h1>
        {rules === null ? <p>Loading…</p> : (
          <ul>{rules.map((r) => <li key={r.ruleId}><b>{r.ruleId}</b> v{r.semanticVersion} · <code>{r.sha256.slice(0, 19)}…</code></li>)}</ul>
        )}
      </section>
    </main>
  );
}
