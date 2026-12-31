/** Stands in for the openEHR record until MOD-09. Keeps compositions in memory: they are lost on restart. */
import { randomUUID } from "node:crypto";
import type { EhrAdapter } from "@vtx/contracts";

type Commit = Parameters<EhrAdapter["commitComposition"]>[0];
export class StubEhr implements EhrAdapter {
  readonly commits: (Commit & { compositionUid: string })[] = [];
  async commitComposition(input: Commit) {
    const compositionUid = `${randomUUID()}::vtx-stub::1`;
    this.commits.push({ ...input, compositionUid });
    if (this.commits.length > 1000) this.commits.shift();
    return { compositionUid };
  }
}
