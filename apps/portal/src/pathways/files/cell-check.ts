/** The checker behind the rule editor's own cells. The engine skips a cell it cannot read without saying so, so we ask first. */
import init, { validateExpression, validateUnaryExpression } from "@gorules/zen-engine-wasm";
import type { CellCheck } from "@vtx/mod-02-pathways";

let ready: Promise<CellCheck> | undefined;
export const loadCellCheck = () => (ready ??= (async () => {
  await init(); // does nothing when the rule editor has already started it
  return (text, side) => {
    const e = side === "input" ? validateUnaryExpression(text) : validateExpression(text);
    return e ? "The rules engine cannot read this." : null;
  };
})());
