/** Browser stand-in for the one node:crypto call rules-core makes: createHash("sha256").update(text).digest("hex"). */
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";

export function createHash(algorithm: "sha256") {
  if (algorithm !== "sha256") throw new Error(`Unsupported hash: ${algorithm}`);
  const h = sha256.create();
  const api = {
    update(text: string, _encoding?: "utf8") { h.update(utf8ToBytes(text)); return api; },
    digest(_encoding: "hex") { return bytesToHex(h.digest()); },
  };
  return api;
}
