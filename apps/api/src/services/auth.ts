import argon2 from "argon2";
import { createHash, randomBytes } from "node:crypto";
import { encrypt } from "../lib/crypto";
import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { LEGAL_VERSIONS, parisYmd, type AccountRole, type AccountStatus, type RegisterBody } from "@equideos/shared";
import { account, connectionLog, consent, privateIdentity, profile, session } from "../db/schema";
import type { Db } from "../db/client";
import { config } from "../lib/config";
import { AppError } from "../lib/errors";
import { audit } from "./audit";
import { findCommuneByPostalCode } from "./zones";

/** Versions des textes juridiques acceptés à l'inscription (packages/shared/src/legal.ts). */
export const DOCUMENT_VERSIONS = LEGAL_VERSIONS;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

/**
 * Inscription. La réponse est la même que l'e-mail existe ou non (pas d'énumération des comptes) :
 * renvoie l'identifiant créé, ou null si l'e-mail était déjà pris.
 */
export async function register(db: Db, body: RegisterBody, now: Date = new Date()): Promise<string | null> {
  if (!isAdult(body.birthDate, now))
    throw new AppError(422, "MINOR", "L'application est réservée aux personnes majeures.");
  const commune = await findCommuneByPostalCode(db, body.postalCode, body.communeInsee);
  if (!commune) throw new AppError(422, "COMMUNE_NOT_FOUND", "Code postal inconnu. Vérifiez-le ou contactez le service client.");
  const passwordHash = await argon2.hash(body.password, { type: argon2.argon2id });
  return db.transaction(async (tx) => {
    const [existing] = await tx.select({ id: account.id }).from(account).where(eq(account.email, body.email));
    if (existing) return null; // un courriel « vous avez déjà un compte » sera envoyé par le travailleur (à brancher)
    const [taken] = await tx.select({ id: profile.accountId }).from(profile).where(sql`${profile.pseudo} = ${body.pseudo}`);
    if (taken) throw new AppError(409, "PSEUDO_TAKEN", "Ce pseudo est déjà utilisé.");
    const [a] = await tx
      .insert(account)
      .values({ email: body.email, passwordHash, adultDeclared: true, newsletter: body.newsletter ?? false })
      .returning({ id: account.id });
    const id = a!.id;
    await tx.insert(profile).values({ accountId: id, pseudo: body.pseudo, professional: body.professional ?? false, postalCode: body.postalCode, communeInsee: commune.insee, lat: commune.lat, lon: commune.lon });
    await tx.insert(privateIdentity).values({
      accountId: id,
      firstName: body.firstName,
      lastName: body.lastName,
      phone: body.phone ?? null,
      customerNumberEnc: body.customerNumber ? encrypt(body.customerNumber) : null,
    });
    await tx.insert(consent).values(
      (Object.entries(DOCUMENT_VERSIONS) as [string, string][]).map(([document, version]) => ({ accountId: id, document, version, acceptedAt: now })),
    );
    await audit(tx, { actorId: id, actorRole: "member", entityType: "account", entityId: id, action: "register", after: { status: "pending" } });
    return id;
  });
}

function isAdult(birth: string, now: Date): boolean {
  const today = parisYmd(now);
  const [y, m, d] = birth.split("-").map(Number) as [number, number, number];
  const eighteenth = `${String(y + 18).padStart(4, "0")}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  return eighteenth <= today;
}

const LOGIN_ALLOWED: AccountStatus[] = ["pending", "validated", "suspended"];

export async function login(
  db: Db,
  email: string,
  password: string,
  deviceLabel?: string,
  meta: { ip?: string; userAgent?: string } = {},
): Promise<{ token: string; status: AccountStatus }> {
  const [a] = await db.select().from(account).where(eq(account.email, email.toLowerCase()));
  const ok = a ? await argon2.verify(a.passwordHash, password) : await argon2.verify(DUMMY_HASH, password).then(() => false);
  if (!a || !ok || !LOGIN_ALLOWED.includes(a.status)) throw new AppError(401, "INVALID_CREDENTIALS", "E-mail ou mot de passe incorrect.");
  const token = randomBytes(32).toString("base64url");
  await db.insert(session).values({
    accountId: a.id,
    tokenHash: hashToken(token),
    deviceLabel: deviceLabel ?? null,
    expiresAt: new Date(Date.now() + config.sessionIdleDays * 86_400_000),
  });
  await db.update(account).set({ lastActiveAt: new Date() }).where(eq(account.id, a.id));
  // Donnée technique de connexion gardée 1 an (obligation des hébergeurs, politique de confidentialité).
  await db.insert(connectionLog).values({ accountId: a.id, ip: meta.ip ?? null, userAgent: meta.userAgent?.slice(0, 300) ?? null });
  return { token, status: a.status };
}

// Empreinte factice : la vérification prend le même temps que l'e-mail existe ou non.
const DUMMY_HASH = await argon2.hash("compte-inexistant", { type: argon2.argon2id });

export interface SessionInfo {
  sessionId: string;
  accountId: string;
  status: AccountStatus;
  roles: AccountRole[];
}

export async function resolveSession(db: Db, token: string): Promise<SessionInfo | null> {
  const now = new Date();
  const [row] = await db
    .select({ sessionId: session.id, accountId: account.id, status: account.status, roles: account.roles, lastUsedAt: session.lastUsedAt })
    .from(session)
    .innerJoin(account, eq(account.id, session.accountId))
    .where(and(eq(session.tokenHash, hashToken(token)), isNull(session.revokedAt), gt(session.expiresAt, now)));
  if (!row) return null;
  if (now.getTime() - row.lastUsedAt.getTime() > 3600_000) {
    // Glissement de l'expiration au plus une fois par heure.
    await db
      .update(session)
      .set({ lastUsedAt: now, expiresAt: new Date(now.getTime() + config.sessionIdleDays * 86_400_000) })
      .where(eq(session.id, row.sessionId));
  }
  return { sessionId: row.sessionId, accountId: row.accountId, status: row.status, roles: row.roles };
}

export async function logout(db: Db, sessionId: string) {
  await db.update(session).set({ revokedAt: new Date() }).where(eq(session.id, sessionId));
}

export async function setPushToken(db: Db, sessionId: string, pushToken: string | null) {
  await db.update(session).set({ pushToken }).where(eq(session.id, sessionId));
}

/** Validation d'un compte par le CRC (ligne de commande en attendant le back-office). */
export async function setAccountStatus(db: Db, email: string, status: AccountStatus, actorId: string | null, reason?: string) {
  const [a] = await db.select().from(account).where(eq(account.email, email));
  if (!a) throw new Error(`Compte introuvable : ${email}`);
  await db.transaction(async (tx) => {
    await tx
      .update(account)
      .set({ status, validatedAt: status === "validated" ? new Date() : a.validatedAt, version: sql`${account.version} + 1` })
      .where(eq(account.id, a.id));
    if (status !== "validated") await tx.update(session).set({ revokedAt: new Date() }).where(and(eq(session.accountId, a.id), isNull(session.revokedAt)));
    await audit(tx, { actorId, actorRole: "crc", entityType: "account", entityId: a.id, action: "set_status", before: { status: a.status }, after: { status }, reason: reason ?? null });
  });
  return a.id;
}
