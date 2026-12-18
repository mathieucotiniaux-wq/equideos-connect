/**
 * Fermeture d'un compte (par le membre, ou pour 3 ans d'inactivité) et archive légale.
 * - Bloquée tant qu'un engagement ne peut pas être annulé seul : commande groupée non terminée, relais retenu ou confirmé.
 * - Sinon : annonces ouvertes annulées, réponses retirées, profil remplacé par « Membre supprimé », sessions révoquées.
 * - Identité gardée 5 ans et coordonnées 1 an dans legal_archive (décret n° 2021-1362), vidées ensuite par le job de conservation.
 */
import argon2 from "argon2";
import { randomBytes } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { RETENTION } from "@equideos/shared";
import { account, legalArchive, privateIdentity, profile, session } from "../db/schema";
import type { Db, Tx } from "../db/client";
import { AppError } from "../lib/errors";
import type { Actor } from "./actor";
import { audit } from "./audit";
import { cancelFoal, withdrawFoalResponse } from "./foal/commands";
import { cancelHelp, withdrawHelpResponse } from "./help/commands";
import { cancelRelay, withdrawResponse } from "./relays/commands";

const YEAR = 365.25 * 86_400_000;
const CLOSED_NOTE = "Compte fermé";

export interface ClosureBlocker {
  service: "group_order" | "relay";
  interactionId: string;
  label: string;
}

/** Engagements à terminer d'abord : l'app ne peut pas les annuler à la place du membre sans léser les autres. */
export async function closureBlockers(db: Db | Tx, accountId: string): Promise<ClosureBlocker[]> {
  const orders = await db.execute<{ id: string; ec_code: string }>(sql`
    SELECT DISTINCT go.interaction_id AS id, go.ec_code FROM participation pa
    JOIN group_order go ON go.interaction_id = pa.interaction_id
    WHERE pa.account_id = ${accountId} AND pa.status IN ('interested', 'placed', 'paid')
      AND go.status NOT IN ('terminated', 'expired', 'cancelled')`);
  const relays = await db.execute<{ id: string; commune: string }>(sql`
    SELECT DISTINCT r.interaction_id AS id, c.name AS commune FROM relay_request r
    JOIN interaction i ON i.id = r.interaction_id JOIN commune c ON c.insee = i.commune_insee
    LEFT JOIN participation pa ON pa.interaction_id = i.id AND pa.account_id = ${accountId}
    LEFT JOIN relay_response rr ON rr.participation_id = pa.id
    WHERE r.status IN ('selected', 'confirmed')
      AND (i.initiator_id = ${accountId} OR rr.status IN ('selected', 'confirmed'))`);
  return [
    ...orders.map((o) => ({ service: "group_order" as const, interactionId: o.id, label: `Commande groupée ${o.ec_code} en cours` })),
    ...relays.map((r) => ({ service: "relay" as const, interactionId: r.id, label: `Relais retenu ou confirmé à ${r.commune}` })),
  ];
}

/** Ce que l'app annule ou retire seule avant de fermer le compte. */
async function releaseOpenItems(db: Db, actor: Actor, now: Date) {
  const c = { db, actor, now };
  const me = actor.accountId;
  const rows = await db.execute<{ id: string; service: string; mine: boolean; status: string }>(sql`
    SELECT i.id, i.service, true AS mine, coalesce(r.status::text, h.status::text, f.status::text) AS status
    FROM interaction i
    LEFT JOIN relay_request r ON r.interaction_id = i.id
    LEFT JOIN help_post h ON h.interaction_id = i.id
    LEFT JOIN foal_post f ON f.interaction_id = i.id
    WHERE i.initiator_id = ${me} AND i.service IN ('relay', 'help', 'adopt_my_foal')
      AND (r.status IN ('published', 'responses_received') OR h.status IN ('open', 'pending_review') OR f.status = 'open')
    UNION ALL
    SELECT pa.interaction_id, i.service, false, coalesce(rr.status::text, hr.status::text, fr.status::text)
    FROM participation pa JOIN interaction i ON i.id = pa.interaction_id
    LEFT JOIN relay_response rr ON rr.participation_id = pa.id
    LEFT JOIN help_response hr ON hr.participation_id = pa.id
    LEFT JOIN foal_response fr ON fr.participation_id = pa.id
    WHERE pa.account_id = ${me} AND i.initiator_id <> ${me}
      AND (rr.status = 'sent' OR hr.status IN ('sent', 'retained') OR fr.status IN ('sent', 'proposed'))
      AND coalesce((SELECT status::text FROM help_post WHERE interaction_id = i.id), 'open') IN ('open', 'pending_review')`);
  for (const r of rows) {
    if (r.service === "relay") await (r.mine ? cancelRelay(c, r.id, CLOSED_NOTE) : withdrawResponse(c, r.id));
    else if (r.service === "help") await (r.mine ? cancelHelp(c, r.id, "other", CLOSED_NOTE) : withdrawHelpResponse(c, r.id));
    else await (r.mine ? cancelFoal(c, r.id, "other", CLOSED_NOTE) : withdrawFoalResponse(c, r.id));
  }
}

/** Remplace le profil et l'identité, archive ce que la loi impose, révoque les sessions. */
export async function anonymizeAccount(tx: Tx, accountId: string, closedBy: "member" | "inactivity" | "refused" | "crc", now: Date, actorId: string | null = accountId) {
  const [a] = await tx
    .select({ email: account.email, status: account.status, pseudo: profile.pseudo, firstName: privateIdentity.firstName, lastName: privateIdentity.lastName, phone: privateIdentity.phone })
    .from(account)
    .innerJoin(profile, eq(profile.accountId, account.id))
    .leftJoin(privateIdentity, eq(privateIdentity.accountId, account.id))
    .where(eq(account.id, accountId));
  if (!a || a.status === "anonymized") return;
  await tx.insert(legalArchive).values({
    accountId,
    closedAt: now,
    closedBy,
    lastName: a.lastName,
    firstName: a.firstName,
    identityPurgeAt: new Date(now.getTime() + RETENTION.identityYears * YEAR),
    email: a.email,
    phone: a.phone,
    pseudo: a.pseudo,
    contactPurgeAt: new Date(now.getTime() + RETENTION.contactYears * YEAR),
  });
  const tag = accountId.replace(/-/g, "").slice(-6).toUpperCase();
  await tx
    .update(account)
    .set({ status: "anonymized", anonymizedAt: now, email: `supprime-${accountId}@invalid.equideos`, passwordHash: await argon2.hash(randomBytes(24).toString("hex")), newsletter: false })
    .where(eq(account.id, accountId));
  await tx.update(profile).set({ pseudo: `Membre_supprime_${tag}`, bio: null, avatarKey: null, activities: [], professional: false, updatedAt: now }).where(eq(profile.accountId, accountId));
  await tx.update(privateIdentity).set({ firstName: null, lastName: null, phone: null, customerNumberEnc: null, customerVerifiedAt: null }).where(eq(privateIdentity.accountId, accountId));
  await tx.update(session).set({ revokedAt: now, pushToken: null }).where(eq(session.accountId, accountId));
  await audit(tx, { actorId, actorRole: closedBy === "crc" ? "crc" : closedBy === "member" ? "member" : "system", entityType: "account", entityId: accountId, action: "account_closed", before: { status: a.status }, after: { status: "anonymized", closedBy } });
}

/** Fermeture demandée par le membre, mot de passe à l'appui. */
export async function closeAccount(c: { db: Db; actor: Actor; now?: Date }, password: string): Promise<void> {
  const now = c.now ?? new Date();
  const [a] = await c.db.select({ hash: account.passwordHash }).from(account).where(eq(account.id, c.actor.accountId));
  if (!a || !(await argon2.verify(a.hash, password))) throw new AppError(403, "BAD_PASSWORD", "Mot de passe incorrect.");
  const blockers = await closureBlockers(c.db, c.actor.accountId);
  if (blockers.length)
    throw new AppError(409, "CLOSURE_BLOCKED", "Terminez ou annulez d'abord vos échanges en cours.", { blockers });
  await releaseOpenItems(c.db, c.actor, now);
  await c.db.transaction((tx) => anonymizeAccount(tx, c.actor.accountId, "member", now));
}
