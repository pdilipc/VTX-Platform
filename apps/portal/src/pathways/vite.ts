/** Vite settings the pathway configurator needs. Spread into the portal's config. */
import { fileURLToPath } from "node:url";

export const pathwaysVite = {
  resolve: {
    // rules-core hashes with node:crypto. In the browser the same code uses this shim, so there is one hash rule.
    alias: { "node:crypto": fileURLToPath(new URL("./node-crypto-browser.ts", import.meta.url)) },
  },
  // The engine finds its .wasm file next to its own module, so it must not be pre-bundled.
  // Its own dependencies still need it: some are CommonJS, which the dev server cannot serve to a browser as they are.
  optimizeDeps: {
    exclude: ["@gorules/zen-engine-wasm32-wasip1"],
    include: ["@napi-rs/async-runtime", "@napi-rs/wasm-runtime", "@emnapi/core", "@emnapi/runtime"].map((d) => `@gorules/zen-engine-wasm32-wasip1 > ${d}`),
  },
  build: { target: "es2022" },
};
