import { fileURLToPath } from "node:url";
import { buildApp } from "./app.js";

const dir = process.env.VTX_RELEASED_RULES_DIR ?? fileURLToPath(new URL("../../../rules/released", import.meta.url));
const app = buildApp({ releasedRulesDir: dir });
await app.listen({ port: Number(process.env.PORT ?? 3000), host: "127.0.0.1" });
