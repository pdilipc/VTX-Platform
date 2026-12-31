/**
 * Writes a signed release to Git as a commit and a signed tag (FR-26, US-10).
 * Works in a dedicated clone. Git's own configuration there holds the signing key.
 */
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { devNull } from "node:os";
import { promisify } from "node:util";
import type { VtxRuleEnvelope } from "@vtx/rules-core";
import { GovernanceError } from "./errors.js";
import type { SignOffEvidence } from "./sign-off.js";

const run = promisify(execFile);

export const isolatedGitEnv = () => ({ ...process.env, GIT_CONFIG_GLOBAL: devNull, GIT_CONFIG_NOSYSTEM: "1" });

export interface PublishedRelease {
  commit: string;
  /** Removes the local commit and tag. Used when the database refuses the release. */
  undo(): Promise<void>;
  /** Sends the commit and tag to the remote. Does nothing when no remote is configured. */
  push(): Promise<void>;
}
export interface ReleasePublisher {
  publish(envelope: VtxRuleEnvelope, evidence: SignOffEvidence): Promise<PublishedRelease>;
}

export const releaseFileName = (e: Pick<VtxRuleEnvelope, "ruleId" | "semanticVersion">) => `${e.ruleId.toLowerCase()}-v${e.semanticVersion}`;
export const releaseTag = (ruleId: string, version: string) => `release/${ruleId.toLowerCase()}-v${version}`;

export class GitReleasePublisher implements ReleasePublisher {
  private queue: Promise<unknown> = Promise.resolve();
  constructor(private readonly opts: { dir: string; branch?: string; remote?: string }) {}

  /** Local work uses only the release clone's own settings, so a machine-wide signing key is never used by accident. */
  private git = async (...args: string[]) => (await run("git", ["-C", this.opts.dir, ...args], { timeout: 30_000, env: isolatedGitEnv() })).stdout.trim();

  /** One release at a time: they share a working copy. */
  publish(envelope: VtxRuleEnvelope, evidence: SignOffEvidence): Promise<PublishedRelease> {
    const next = this.queue.then(() => this.write(envelope, evidence));
    this.queue = next.catch(() => undefined);
    return next;
  }

  private async write(envelope: VtxRuleEnvelope, evidence: SignOffEvidence): Promise<PublishedRelease> {
    const { dir, branch = "main", remote } = this.opts;
    const tag = envelope.csoApproval!.gitReleaseTag;
    const fail = (why: string) => new GovernanceError(503, "RELEASE_REPOSITORY_NOT_READY", `Nothing was released: ${why}`);
    const head = await this.git("rev-parse", "HEAD").catch(() => { throw fail("the release repository is missing or empty."); });
    if ((await this.git("rev-parse", "--abbrev-ref", "HEAD")) !== branch) throw fail(`the release repository is not on ${branch}.`);
    if (await this.git("status", "--porcelain")) throw fail("the release repository has uncommitted changes.");
    if (await this.git("tag", "--list", tag)) throw fail(`the tag ${tag} already exists.`);

    const name = releaseFileName(envelope);
    const files = [`rules/released/${name}.vtx.json`, `rules/sign-offs/${name}.sign-off.json`] as const;
    if (files.some((f) => existsSync(join(dir, f)))) throw fail(`${name} was already released.`);
    const undo = async () => {
      await this.git("tag", "--delete", tag).catch(() => undefined);
      await this.git("reset", "--hard", head);
      await this.git("clean", "-f", "--", ...files);
    };
    try {
      await mkdir(join(dir, "rules/released"), { recursive: true });
      await mkdir(join(dir, "rules/sign-offs"), { recursive: true });
      await writeFile(join(dir, files[0]), JSON.stringify(envelope, null, 2) + "\n");
      await writeFile(join(dir, files[1]), JSON.stringify(evidence, null, 2) + "\n");
      await this.git("add", "--", ...files);
      const a = envelope.csoApproval!;
      const message = `release: ${envelope.ruleId} v${envelope.semanticVersion}\n\nSigned off by ${a.signedBy} (${a.registration}) at ${a.signedAtUtc}\nHazard: ${a.hazardLogId}\nGraph: ${a.jdmGraphSha256}`;
      await this.git("commit", "-S", "-m", message);
      await this.git("tag", "-s", tag, "-m", message);
      await this.git("verify-tag", tag);
      const commit = await this.git("rev-parse", "HEAD");
      return {
        commit, undo,
        push: async () => { if (remote) await run("git", ["-C", dir, "push", "--atomic", remote, branch, `refs/tags/${tag}`], { timeout: 60_000 }); },
      };
    } catch (e) {
      await undo();
      // The detail is for the server log. It can contain paths, so it is not sent to the browser.
      console.error("Release repository:", (e as { stderr?: string }).stderr?.trim() || (e as Error).message);
      throw fail("Git could not write a signed release.");
    }
  }
}
