/** Builds the hosted demo: the portal and its API in one static page. See demo/server.ts. */
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { pathwaysVite } from "./src/pathways/vite";

const node = (f: string) => fileURLToPath(new URL(`./demo/node/${f}.ts`, import.meta.url));
/** Only our own code gets the stand-in Buffer. The rules engine checks for a real one and would misuse it. */
const buffer = {
  name: "vtx-buffer",
  transform: (code: string, id: string) => (/\/(packages\/governance|apps\/api)\//.test(id) && /\bBuffer\./.test(code) ? { code: `import { Bytes as Buffer } from ${JSON.stringify(node("buffer"))};\n${code}`, map: null } : null),
};
export default defineConfig({
  root: "demo", base: "./", plugins: [{
    // Browsers hide SharedArrayBuffer on a page like this one, and the security key library names it without checking.
    name: "no-shared-array-buffer", enforce: "pre",
    transform: (code, id) => (id.includes("tiny-cbor") ? code.replace("prototype === SharedArrayBuffer.prototype", "false") : undefined),
  }, react(), tailwindcss(), buffer],
  resolve: { alias: [
    { find: "node:crypto", replacement: node("crypto") },
    { find: /^node:fs(\/promises)?$/, replacement: node("fs") },
    { find: /^(node:(path|os|util|child_process)|pg)$/, replacement: node("other") },
    { find: /^fastify$/, replacement: node("fastify") },
    { find: /^@fastify\/cookie$/, replacement: node("cookie") },
    { find: /^@gorules\/zen-engine$/, replacement: node("zen") },
  ] },
  optimizeDeps: pathwaysVite.optimizeDeps,
  build: { ...pathwaysVite.build, outDir: "../dist-demo", emptyOutDir: true },
});
