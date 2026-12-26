// A passkey device in software, for tests only: P-256 keys that answer WebAuthn requests the way a browser would.
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import type { SmartAccountConfig } from "smart-account-kit";

type WebAuthn = Required<NonNullable<SmartAccountConfig["webAuthn"]>>;
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64url");
export const ORIGIN = "http://localhost:3100", RP_ID = "localhost";

export class SoftwarePasskey implements WebAuthn {
  readonly keys = new Map<string, KeyObject>();
  prompts = 0;
  /** Set to make the next prompt fail the way a browser reports a closed one. */
  dismissNext = false;

  private prompt() {
    this.prompts++;
    if (!this.dismissNext) return;
    this.dismissNext = false;
    throw Object.assign(new Error("The operation either timed out or was not allowed."), { name: "NotAllowedError" });
  }
  private clientData = (type: string, challenge: string) => Buffer.from(JSON.stringify({ type, challenge, origin: ORIGIN, crossOrigin: false }));
  // Relying party hash, then the flags "present" and "verified", then a counter that synced passkeys leave at zero.
  private authenticatorData = () => Buffer.concat([sha256(RP_ID), Buffer.from([0x05, 0, 0, 0, 0])]);

  startRegistration: WebAuthn["startRegistration"] = async ({ optionsJSON }) => {
    this.prompt();
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" }), id = b64(randomBytes(20));
    this.keys.set(id, privateKey);
    return { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64(this.clientData("webauthn.create", optionsJSON.challenge)), attestationObject: "",
      publicKey: b64(publicKey.export({ type: "spki", format: "der" })), transports: ["internal"] } };
  };

  startAuthentication: WebAuthn["startAuthentication"] = async ({ optionsJSON }) => {
    this.prompt();
    const id = optionsJSON.allowCredentials?.[0]?.id ?? [...this.keys.keys()].at(-1)!, key = this.keys.get(id);
    if (!key) throw Object.assign(new Error("No passkey."), { name: "NotAllowedError" });
    const client = this.clientData("webauthn.get", optionsJSON.challenge), data = this.authenticatorData();
    return { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64(client), authenticatorData: b64(data), signature: b64(sign("sha256", Buffer.concat([data, sha256(client)]), key)) } };
  };
}
