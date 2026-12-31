/** The same @gorules/zen-engine version the server uses, as WebAssembly. Loaded once, when the page opens. */
import type { RuleEngine } from "@vtx/mod-02-pathways";

let engine: Promise<RuleEngine> | undefined;
export function loadEngine(): Promise<RuleEngine> {
  return (engine ??= import("@gorules/zen-engine-wasm32-wasip1").then((m) => new m.ZenEngine() as unknown as RuleEngine));
}
