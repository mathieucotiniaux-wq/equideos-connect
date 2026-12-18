/**
 * Photos des offres de dépannage : 3 au plus, offres seulement, ajoutées par l'initiateur tant que l'offre est ouverte
 * (ou en attente). Chaque image est réencodée en WebP (1600 px au plus) : les métadonnées (EXIF, position GPS) disparaissent.
 * Dès que l'offre est fermée, le contenu des photos est effacé de la base (décidé le 18/12/2026) ; seule une trace reste.
 * Stockage en base pour la démo ; un stockage d'objets en France prendra le relais en production.
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import sharp from "sharp";
import { HELP_MAX_PHOTOS } from "@equideos/shared";
import { helpPhoto } from "../../db/schema";
import type { Db, Tx } from "../../db/client";
import { checkUrlPart, signUrlPart } from "../../lib/crypto";
import { AppError } from "../../lib/errors";
import { helpAudit, helpNotFound, loadHelpForUpdate, type Ctx } from "./core";

export const PHOTO_MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_SIDE = 1600;
const LINK_TTL_MS = 6 * 3_600_000;

export async function addHelpPhoto(c: Ctx, id: string, input: Buffer): Promise<{ photoId: string }> {
  const now = c.now ?? new Date();
  if (input.length > PHOTO_MAX_UPLOAD_BYTES) throw new AppError(413, "PHOTO_TOO_LARGE", "Photo trop lourde (8 Mo au plus).");
  let out: { data: Buffer; info: { width: number; height: number } };
  try {
    const meta = await sharp(input).metadata();
    if (!meta.format || !["jpeg", "png", "webp", "heif"].includes(meta.format)) throw new Error("format");
    out = await sharp(input).rotate().resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
  } catch {
    throw new AppError(422, "PHOTO_INVALID", "Image illisible. Formats acceptés : JPEG, PNG, WebP ou HEIC.");
  }
  return c.db.transaction(async (tx) => {
    const help = await loadHelpForUpdate(tx, id);
    if (!help || help.initiatorId !== c.actor.accountId) throw helpNotFound();
    if (help.kind !== "offer") throw new AppError(422, "PHOTO_OFFER_ONLY", "Les photos sont réservées aux offres.");
    if (help.status === "closed") throw new AppError(409, "INVALID_STATE", "L'annonce est fermée.");
    const current = await livePhotos(tx, id);
    if (current.length >= HELP_MAX_PHOTOS) throw new AppError(409, "PHOTO_LIMIT", `${HELP_MAX_PHOTOS} photos au plus.`);
    const [p] = await tx
      .insert(helpPhoto)
      .values({ interactionId: id, position: (current.at(-1)?.position ?? 0) + 1, data: out.data, width: out.info.width, height: out.info.height, bytes: out.data.length, createdAt: now })
      .returning({ id: helpPhoto.id });
    await helpAudit(tx, c, id, "photo_add", null, { photoId: p!.id, bytes: out.data.length });
    return { photoId: p!.id };
  });
}

export async function removeHelpPhoto(c: Ctx, id: string, photoId: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const help = await loadHelpForUpdate(tx, id);
    if (!help || help.initiatorId !== c.actor.accountId) throw helpNotFound();
    const res = await tx
      .update(helpPhoto)
      .set({ data: null, removedAt: now, purgedAt: now })
      .where(and(eq(helpPhoto.id, photoId), eq(helpPhoto.interactionId, id), isNull(helpPhoto.removedAt), isNull(helpPhoto.purgedAt)))
      .returning({ id: helpPhoto.id });
    if (!res.length) throw new AppError(404, "NOT_FOUND", "Cette photo n'existe plus.");
    await helpAudit(tx, c, id, "photo_remove", { photoId }, null);
  });
}

/** Efface le contenu de toutes les photos d'une annonce (appelé à la fermeture, dans la même transaction). */
export async function purgeHelpPhotos(tx: Tx, id: string, now: Date): Promise<number> {
  const res = await tx
    .update(helpPhoto)
    .set({ data: null, purgedAt: now })
    .where(and(eq(helpPhoto.interactionId, id), isNull(helpPhoto.purgedAt)))
    .returning({ id: helpPhoto.id });
  return res.length;
}

async function livePhotos(tx: Tx | Db, id: string) {
  return tx
    .select({ id: helpPhoto.id, position: helpPhoto.position, width: helpPhoto.width, height: helpPhoto.height })
    .from(helpPhoto)
    .where(and(eq(helpPhoto.interactionId, id), isNull(helpPhoto.purgedAt)))
    .orderBy(asc(helpPhoto.position));
}

const linkExpiry = (now: Date) => Math.floor((now.getTime() + LINK_TTL_MS) / 3_600_000) * 3_600_000; // arrondi : liens stables (cache)
export const signedPhotoUrl = (photoId: string, now: Date) => {
  const e = linkExpiry(now);
  return `/v1/help-photos/${photoId}?e=${e}&s=${signUrlPart(photoId, e)}`;
};

/** Photos visibles d'une annonce, avec un lien signé valable 6 h. */
export async function photoLinks(db: Db, id: string, now: Date = new Date()) {
  return (await livePhotos(db, id)).map((p) => ({ id: p.id, width: p.width, height: p.height, url: signedPhotoUrl(p.id, now) }));
}

/** Image servie par lien signé ; 404 si le lien est faux ou expiré, ou si la photo a été effacée. */
export async function readHelpPhoto(db: Db, photoId: string, expires: number, sig: string): Promise<Buffer> {
  if (!checkUrlPart(photoId, expires, sig)) throw new AppError(404, "NOT_FOUND", "Photo introuvable.");
  const [p] = await db
    .select({ data: helpPhoto.data })
    .from(helpPhoto)
    .innerJoin(sql`help_post h`, sql`h.interaction_id = ${helpPhoto.interactionId}`)
    .where(and(eq(helpPhoto.id, photoId), isNull(helpPhoto.purgedAt), sql`h.status <> 'closed'`));
  if (!p?.data) throw new AppError(404, "NOT_FOUND", "Photo introuvable.");
  return p.data;
}
