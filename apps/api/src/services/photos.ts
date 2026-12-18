/**
 * Photos des annonces (Se dépanner, Adopt my foal) : 3 au plus par annonce. Chaque image est réencodée en WebP
 * (1600 px au plus) : les métadonnées (EXIF, position GPS) disparaissent. Dès que l'annonce est close, le contenu
 * est effacé de la base (décidé le 18/12/2026) ; seule une trace reste. Stockage en base pour la démo ;
 * un stockage d'objets en France prendra le relais en production.
 */
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import sharp from "sharp";
import { helpPhoto } from "../db/schema";
import type { Db, Tx } from "../db/client";
import { checkUrlPart, signUrlPart } from "../lib/crypto";
import { AppError } from "../lib/errors";

export const PHOTO_MAX_UPLOAD_BYTES = 8 * 1024 * 1024;
const MAX_SIDE = 1600;
const LINK_TTL_MS = 6 * 3_600_000;

export interface EncodedPhoto {
  data: Buffer;
  info: { width: number; height: number };
}

/** Réencode l'image hors transaction (opération lente). */
export async function encodePhoto(input: Buffer): Promise<EncodedPhoto> {
  if (input.length > PHOTO_MAX_UPLOAD_BYTES) throw new AppError(413, "PHOTO_TOO_LARGE", "Photo trop lourde (8 Mo au plus).");
  try {
    const meta = await sharp(input).metadata();
    if (!meta.format || !["jpeg", "png", "webp", "heif"].includes(meta.format)) throw new Error("format");
    return await sharp(input).rotate().resize({ width: MAX_SIDE, height: MAX_SIDE, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
  } catch {
    throw new AppError(422, "PHOTO_INVALID", "Image illisible. Formats acceptés : JPEG, PNG, WebP ou HEIC.");
  }
}

export async function insertPhoto(tx: Tx, interactionId: string, out: EncodedPhoto, max: number, now: Date): Promise<string> {
  const current = await livePhotos(tx, interactionId);
  if (current.length >= max) throw new AppError(409, "PHOTO_LIMIT", `${max} photos au plus.`);
  const [p] = await tx
    .insert(helpPhoto)
    .values({ interactionId, position: (current.at(-1)?.position ?? 0) + 1, data: out.data, width: out.info.width, height: out.info.height, bytes: out.data.length, createdAt: now })
    .returning({ id: helpPhoto.id });
  return p!.id;
}

export async function removePhoto(tx: Tx, interactionId: string, photoId: string, now: Date): Promise<void> {
  const res = await tx
    .update(helpPhoto)
    .set({ data: null, removedAt: now, purgedAt: now })
    .where(and(eq(helpPhoto.id, photoId), eq(helpPhoto.interactionId, interactionId), isNull(helpPhoto.removedAt), isNull(helpPhoto.purgedAt)))
    .returning({ id: helpPhoto.id });
  if (!res.length) throw new AppError(404, "NOT_FOUND", "Cette photo n'existe plus.");
}

/** Efface le contenu de toutes les photos d'une annonce (appelé à la fermeture, dans la même transaction). */
export async function purgePhotos(tx: Tx, interactionId: string, now: Date): Promise<number> {
  const res = await tx
    .update(helpPhoto)
    .set({ data: null, purgedAt: now })
    .where(and(eq(helpPhoto.interactionId, interactionId), isNull(helpPhoto.purgedAt)))
    .returning({ id: helpPhoto.id });
  return res.length;
}

export async function livePhotos(tx: Tx | Db, interactionId: string) {
  return tx
    .select({ id: helpPhoto.id, position: helpPhoto.position, width: helpPhoto.width, height: helpPhoto.height })
    .from(helpPhoto)
    .where(and(eq(helpPhoto.interactionId, interactionId), isNull(helpPhoto.purgedAt)))
    .orderBy(asc(helpPhoto.position));
}

const linkExpiry = (now: Date) => Math.floor((now.getTime() + LINK_TTL_MS) / 3_600_000) * 3_600_000; // arrondi : liens stables (cache)
export const signedPhotoUrl = (photoId: string, now: Date) => {
  const e = linkExpiry(now);
  return `/v1/photos/${photoId}?e=${e}&s=${signUrlPart(photoId, e)}`;
};

/** Photos visibles d'une annonce, avec un lien signé valable 6 h. */
export async function photoLinks(db: Db, interactionId: string, now: Date = new Date()) {
  return (await livePhotos(db, interactionId)).map((p) => ({ id: p.id, width: p.width, height: p.height, url: signedPhotoUrl(p.id, now) }));
}

/** Image servie par lien signé ; 404 si le lien est faux ou expiré, si la photo est effacée ou l'annonce close. */
export async function readPhoto(db: Db, photoId: string, expires: number, sig: string): Promise<Buffer> {
  if (!checkUrlPart(photoId, expires, sig)) throw new AppError(404, "NOT_FOUND", "Photo introuvable.");
  const [p] = await db
    .select({ data: helpPhoto.data })
    .from(helpPhoto)
    .innerJoin(sql`interaction i`, sql`i.id = ${helpPhoto.interactionId}`)
    .where(and(eq(helpPhoto.id, photoId), isNull(helpPhoto.purgedAt), sql`i.closed_at IS NULL`));
  if (!p?.data) throw new AppError(404, "NOT_FOUND", "Photo introuvable.");
  return p.data;
}
