/** Local development and tests only: a throwaway release repository with its own signing key. */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { isolatedGitEnv } from "./release-publisher.js";

export function createDevReleaseRepo(dirIn: string): string {
  const dir = resolve(dirIn);
  const repo = join(dir, "release-repo");
  if (existsSync(join(repo, ".git"))) return repo;
  mkdirSync(repo, { recursive: true });
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, ...a], { stdio: "pipe", env: isolatedGitEnv() });
  git("init", "-q", "-b", "main");
  const email = "release-bot@vtx.invalid";
  const conf: Record<string, string> = { "user.name": "VTX dev release bot", "user.email": email, "commit.gpgsign": "false" };

  const key = join(dir, "dev-signing-key");
  try {
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-C", email, "-f", key], { stdio: "pipe" });
    const pub = execFileSync("ssh-keygen", ["-y", "-f", key], { encoding: "utf8" }).trim();
    writeFileSync(join(dir, "allowed-signers"), `${email} ${pub}\n`);
    Object.assign(conf, { "gpg.format": "ssh", "user.signingkey": key, "gpg.ssh.allowedSignersFile": join(dir, "allowed-signers") });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
    rmSync(repo, { recursive: true, force: true }); // so the next start tries again
    throw new Error("ssh-keygen was not found. Install OpenSSH (included with macOS and Git for Windows; openssh-client on Linux) to sign development releases.");
  }
  for (const [k, v] of Object.entries(conf)) git("config", k, v);
  writeFileSync(join(repo, "README.md"), "Development release repository. Demo data only.\n");
  git("add", "README.md");
  git("commit", "-q", "-m", "init");
  return repo;
}
