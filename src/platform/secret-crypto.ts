import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { z } from "zod";

const secretName = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const owner = z.object({ tenantId: z.string().uuid(), botId: z.string().uuid() }).strict();

export type SecretOwner = Readonly<z.infer<typeof owner>>;
export type EncryptedSecret = Readonly<{
  version: 1;
  nonce: string;
  ciphertext: string;
  tag: string;
}>;

export function parseSecretAssignments(input: string): Map<string, string> {
  if (Buffer.byteLength(input, "utf8") > 256 * 1024) throw new Error("Secret input too large");
  const entries = new Map<string, string>();
  for (const line of input.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const separator = line.indexOf("=");
    if (separator < 1) throw new Error("Expected KEY=VALUE");
    const name = line.slice(0, separator).trim();
    const value = line.slice(separator + 1);
    if (!secretName.test(name) || entries.has(name) || !value) {
      throw new Error("Invalid or duplicate secret assignment");
    }
    entries.set(name, value);
  }
  if (!entries.size) throw new Error("No secret assignments");
  return entries;
}

function decodeBase64(value: string, length?: number): Buffer {
  const decoded = Buffer.from(value, "base64");
  if (decoded.toString("base64") !== value || (length !== undefined && decoded.length !== length)) {
    throw new Error("Invalid cryptographic encoding");
  }
  return decoded;
}

// The key is deployment-managed and never exposed to an agent or client.
export function loadVaultKey(value: string | undefined): Buffer {
  if (!value) throw new Error("CHATBOT_VAULT_KEY is required");
  return decodeBase64(value, 32);
}

function associatedData(scope: SecretOwner, name: string): Buffer {
  const ids = owner.parse(scope);
  if (!secretName.test(name)) throw new Error("Invalid secret name");
  return Buffer.from(JSON.stringify(["agent-platform-vault", 1, ids.tenantId, ids.botId, name]));
}

export function encryptSecret(
  key: Buffer,
  scope: SecretOwner,
  name: string,
  plaintext: string,
): EncryptedSecret {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, nonce);
  cipher.setAAD(associatedData(scope, name));
  const ciphertext = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  return {
    version: 1,
    nonce: nonce.toString("base64"),
    ciphertext: ciphertext.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
  };
}

// Internal trusted executor primitive only. Authorization must be checked
// before invoking it; no API or agent tool may expose decrypted values.
export function decryptSecret(
  key: Buffer,
  scope: SecretOwner,
  name: string,
  secret: EncryptedSecret,
): string {
  try {
    if (secret.version !== 1) throw new Error("Unsupported version");
    const decipher = createDecipheriv("aes-256-gcm", key, decodeBase64(secret.nonce, 12));
    decipher.setAAD(associatedData(scope, name));
    decipher.setAuthTag(decodeBase64(secret.tag, 16));
    return Buffer.concat([
      decipher.update(decodeBase64(secret.ciphertext)),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error("Secret decryption failed");
  }
}
