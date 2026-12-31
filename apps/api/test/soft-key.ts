/** Software security key for tests: real ES256 signatures, so the server's checks run for real. */
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";

const b64 = (b: Buffer) => b.toString("base64url");
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest();

export class SoftKey {
  readonly id = randomBytes(16);
  private readonly pair = generateKeyPairSync("ec", { namedCurve: "P-256" });
  counter = 0;
  /** User verified by PIN or biometric. */
  verified = true;
  constructor(private readonly rpId = "localhost", public origin = "http://localhost:5173") {}

  private authData(attested?: Buffer) {
    const flags = 0x01 | (this.verified ? 0x04 : 0) | (attested ? 0x40 : 0);
    const n = Buffer.alloc(4);
    n.writeUInt32BE(this.counter);
    return Buffer.concat([sha(this.rpId), Buffer.from([flags]), n, attested ?? Buffer.alloc(0)]);
  }
  private client(type: string, challenge: string) {
    return Buffer.from(JSON.stringify({ type, challenge, origin: this.origin, crossOrigin: false }));
  }

  register(challenge: string) {
    const jwk = this.pair.publicKey.export({ format: "jwk" });
    const cose = Buffer.concat([
      Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), Buffer.from(jwk.x!, "base64url"),
      Buffer.from([0x22, 0x58, 0x20]), Buffer.from(jwk.y!, "base64url")]);
    const auth = this.authData(Buffer.concat([Buffer.alloc(16), Buffer.from([0, this.id.length]), this.id, cose]));
    const cborText = (s: string) => Buffer.concat([Buffer.from([0x60 | s.length]), Buffer.from(s)]);
    const attestationObject = Buffer.concat([
      Buffer.from([0xa3]), cborText("fmt"), cborText("none"), cborText("attStmt"), Buffer.from([0xa0]),
      cborText("authData"), Buffer.from([0x58, auth.length]), auth]);
    return {
      id: b64(this.id), rawId: b64(this.id), type: "public-key", clientExtensionResults: {},
      response: { clientDataJSON: b64(this.client("webauthn.create", challenge)), attestationObject: b64(attestationObject), transports: ["usb"] },
    };
  }
  authenticate(challenge: string) {
    this.counter++;
    const client = this.client("webauthn.get", challenge);
    const auth = this.authData();
    return {
      id: b64(this.id), rawId: b64(this.id), type: "public-key", clientExtensionResults: {},
      response: {
        clientDataJSON: b64(client), authenticatorData: b64(auth),
        signature: b64(sign("sha256", Buffer.concat([auth, sha(client)]), this.pair.privateKey)),
      },
    };
  }
}
