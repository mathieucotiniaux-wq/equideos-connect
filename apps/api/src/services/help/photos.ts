/**
 * Photos des offres de dépannage : 3 au plus, offres seulement, ajoutées par l'initiateur tant que l'offre est ouverte
 * (ou en attente). Effacées dès que l'offre est fermée. Le traitement des images est dans services/photos.ts.
 */
import { HELP_MAX_PHOTOS } from "@equideos/shared";
import { AppError } from "../../lib/errors";
import { encodePhoto, insertPhoto, purgePhotos, removePhoto } from "../photos";
import { helpAudit, helpNotFound, loadHelpForUpdate, type Ctx } from "./core";

export { PHOTO_MAX_UPLOAD_BYTES, photoLinks, signedPhotoUrl, readPhoto as readHelpPhoto } from "../photos";
export const purgeHelpPhotos = purgePhotos;

export async function addHelpPhoto(c: Ctx, id: string, input: Buffer): Promise<{ photoId: string }> {
  const now = c.now ?? new Date();
  const out = await encodePhoto(input);
  return c.db.transaction(async (tx) => {
    const help = await loadHelpForUpdate(tx, id);
    if (!help || help.initiatorId !== c.actor.accountId) throw helpNotFound();
    if (help.kind !== "offer") throw new AppError(422, "PHOTO_OFFER_ONLY", "Les photos sont réservées aux offres.");
    if (help.status === "closed") throw new AppError(409, "INVALID_STATE", "L'annonce est fermée.");
    const photoId = await insertPhoto(tx, id, out, HELP_MAX_PHOTOS, now);
    await helpAudit(tx, c, id, "photo_add", null, { photoId, bytes: out.data.length });
    return { photoId };
  });
}

export async function removeHelpPhoto(c: Ctx, id: string, photoId: string): Promise<void> {
  const now = c.now ?? new Date();
  await c.db.transaction(async (tx) => {
    const help = await loadHelpForUpdate(tx, id);
    if (!help || help.initiatorId !== c.actor.accountId) throw helpNotFound();
    await removePhoto(tx, id, photoId, now);
    await helpAudit(tx, c, id, "photo_remove", { photoId }, null);
  });
}
