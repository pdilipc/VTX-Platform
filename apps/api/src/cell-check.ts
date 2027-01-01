/**
 * Asks the rules engine whether it can read one cell. The engine skips a cell it cannot read without saying so, and the
 * row then never works. Only errors in the writing count: a cell that needs a patient's value to run is fine.
 */
import { evaluateExpressionSync, evaluateUnaryExpressionSync } from "@gorules/zen-engine";
import type { CellCheck } from "@vtx/mod-02-pathways";

export const cellCheck: CellCheck = (text, side) => {
  try {
    if (side === "input") evaluateUnaryExpressionSync(text, { $: null }); else evaluateExpressionSync(text, {});
  } catch (e) {
    if (/"type":"(lexer|parser|compiler)Error"/.test(String((e as Error).message ?? e))) return "The rules engine cannot read this.";
  }
  return null;
};
