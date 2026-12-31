/** The node:crypto calls the API makes, for the browser. */
import { sha256 } from "@noble/hashes/sha2";
import { utf8ToBytes } from "@noble/hashes/utils";
import { Bytes } from "./buffer";

export const randomUUID = () => crypto.randomUUID();
export const randomBytes = (n: number) => Bytes.from(crypto.getRandomValues(new Uint8Array(n)));
export function createHash(algorithm: "sha256") {
  if (algorithm !== "sha256") throw new Error(`Unsupported hash: ${algorithm}`);
  const h = sha256.create();
  const api = {
    update(text: string, _encoding?: "utf8") { h.update(utf8ToBytes(text)); return api; },
    digest(encoding?: "hex") { const b = Bytes.from(h.digest()); return encoding ? b.toString(encoding) : b; },
  };
  return api;
}
