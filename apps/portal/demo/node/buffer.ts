/** The few Buffer calls the API makes. */
const text = new TextEncoder();
export class Bytes extends Uint8Array {
  static override from(value: unknown, encoding?: unknown): Bytes {
    if (typeof value !== "string") return new Bytes(value as Uint8Array);
    if (encoding === "base64url") return new Bytes([...atob(value.replace(/-/g, "+").replace(/_/g, "/"))].map((c) => c.charCodeAt(0)));
    return new Bytes(text.encode(value));
  }
  override toString(encoding?: string): string {
    if (encoding === "hex") return Array.prototype.map.call(this, (b: number) => b.toString(16).padStart(2, "0")).join("");
    if (encoding === "base64url") return btoa(Array.prototype.map.call(this, (b: number) => String.fromCharCode(b)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    return new TextDecoder().decode(this);
  }
}
