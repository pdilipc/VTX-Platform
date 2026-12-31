/** Vite settings the pathway configurator needs. Spread into the portal's config. */
import { fileURLToPath } from "node:url";

export const pathwaysVite = {
  resolve: {
    // rules-core hashes with node:crypto. In the browser the same code uses this shim, so there is one hash rule.
    alias: { "node:crypto": fileURLToPath(new URL("./node-crypto-browser.ts", import.meta.url)) },
  },
  // These engines find their .wasm file next to their own module, so they must not be pre-bundled.
  // zen-engine-wasm is the editor's own: without it the tables fall back to plain code cells. It is a direct
  // dependency of the portal only so that the dev server can find it. Keep it at the version jdm-editor uses.
  // Its own dependencies still need it: some are CommonJS, which the dev server cannot serve to a browser as they are.
  optimizeDeps: {
    exclude: ["@gorules/zen-engine-wasm32-wasip1", "@gorules/zen-engine-wasm"],
    include: ["@napi-rs/async-runtime", "@napi-rs/wasm-runtime", "@emnapi/core", "@emnapi/runtime"].map((d) => `@gorules/zen-engine-wasm32-wasip1 > ${d}`),
  },
  build: { target: "es2022" },
};
