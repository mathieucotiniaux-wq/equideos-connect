/**
 * Chiffrement des données privées rangées en base (numéro client) : AES-256-GCM.
 * La clé vient de DATA_ENCRYPTION_KEY (32 octets en base64) ; obligatoire en production.
 * Format stocké : « v1:<iv>:<tag>:<texte chiffré> » en base64url.
 */
import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { config } from "./config";

function key(): Buffer {
  const raw = config.dataEncryptionKey;
  if (raw) {
    const k = Buffer.from(raw, "base64");
    if (k.length !== 32) throw new Error("DATA_ENCRYPTION_KEY doit faire 32 octets (base64).");
    return k;
  }
  if (config.env === "production") throw new Error("Variable d'environnement manquante : DATA_ENCRYPTION_KEY");
  return createHash("sha256").update("equideos-connect-dev-only").digest(); // développement et tests seulement
}

export function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), data.toString("base64url")].join(":");
}

export function decrypt(stored: string): string {
  const [v, iv, tag, data] = stored.split(":");
  if (v !== "v1" || !iv || !tag || !data) throw new Error("Donnée chiffrée illisible.");
  const d = createDecipheriv("aes-256-gcm", key(), Buffer.from(iv, "base64url"));
  d.setAuthTag(Buffer.from(tag, "base64url"));
  return Buffer.concat([d.update(Buffer.from(data, "base64url")), d.final()]).toString("utf8");
}

/** Lien d'image signé et daté (les balises image ne peuvent pas envoyer le jeton de session). */
export function signUrlPart(value: string, expiresAt: number): string {
  return createHmac("sha256", key()).update(`img:${value}:${expiresAt}`).digest("base64url").slice(0, 32);
}
export function checkUrlPart(value: string, expiresAt: number, sig: string, now = Date.now()): boolean {
  if (!Number.isFinite(expiresAt) || expiresAt < now) return false;
  const a = Buffer.from(signUrlPart(value, expiresAt));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}
