/**
 * Back-office, Se dépanner : file de modération (catégorie « Autre » avant publication, mots à vérifier) et retrait
 * d'une annonce ouverte. Le CRC voit l'annonce et le pseudo, jamais les conversations.
 */
import { sql } from "drizzle-orm";
import type { HelpCategory, HelpCloseReason, HelpKind, HelpStatus, HelpUnit } from "@equideos/shared";
import type { Db } from "../db/client";
import { assertCrc, type AdminCtx } from "./admin";
import { moderateHelp } from "./help/commands";
import { signedPhotoUrl } from "./help/photos";

export interface HelpAdminRow {
  id: string;
  kind: HelpKind;
  status: HelpStatus;
  closeReason: HelpCloseReason | null;
  closeNote: string | null;
  category: HelpCategory;
  product: string;
  quantity: number;
  unit: HelpUnit;
  description: string | null;
  dlc: string | null;
  sealed: boolean;
  urgent: boolean;
  reviewWords: string[];
  reviewed: boolean;
  commune: string;
  initiator: { id: string; pseudo: string };
  createdAt: string;
  deadlineAt: string;
  activeResponses: number;
  photos: string[];
}

/** queue : à vérifier ; open : toutes les annonces ouvertes ; closed : 100 dernières fermées. */
export async function listHelpForCrc(db: Db, state: "queue" | "open" | "closed"): Promise<HelpAdminRow[]> {
  const where =
    state === "queue"
      ? sql`h.status = 'pending_review' OR (h.status = 'open' AND h.review_words IS NOT NULL AND h.reviewed_at IS NULL)`
      : state === "open"
      ? sql`h.status = 'open'`
      : sql`h.status = 'closed'`;
  const rows = await db.execute<{
    id: string;
    kind: HelpKind;
    status: HelpStatus;
    close_reason: HelpCloseReason | null;
    close_note: string | null;
    category: HelpCategory;
    product: string;
    quantity: number;
    unit: HelpUnit;
    description: string | null;
    dlc: string | null;
    sealed: boolean;
    urgent: boolean;
    review_words: string[] | string | null;
    reviewed_at: Date | null;
    commune: string;
    department: string;
    initiator_id: string;
    pseudo: string;
    created_at: Date;
    deadline_at: Date;
    active: number;
  }>(sql`
    SELECT h.interaction_id AS id, h.kind, h.status, h.close_reason, h.close_note, h.category, h.product, h.quantity, h.unit,
           h.description, to_char(h.dlc, 'YYYY-MM-DD') AS dlc, h.sealed, h.urgent, h.review_words, h.reviewed_at,
           c.name AS commune, c.department, i.initiator_id, p.pseudo, i.created_at, i.deadline_at,
           (SELECT count(*)::int FROM participation pa JOIN help_response hr ON hr.participation_id = pa.id
              WHERE pa.interaction_id = i.id AND hr.status IN ('sent', 'retained')) AS active
    FROM help_post h JOIN interaction i ON i.id = h.interaction_id
    JOIN commune c ON c.insee = i.commune_insee JOIN profile p ON p.account_id = i.initiator_id
    WHERE ${where}
    ORDER BY ${state === "closed" ? sql`i.closed_at DESC` : sql`i.created_at ASC`}
    LIMIT 100`);
  const arr = (v: string[] | string | null) => (v === null ? [] : Array.isArray(v) ? v : v.replace(/^\{|\}$/g, "").split(",").filter(Boolean).map((s) => s.replace(/^"|"$/g, "")));
  const now = new Date();
  const ids = rows.map((r) => r.id);
  const photos = ids.length
    ? await db.execute<{ id: string; interaction_id: string }>(sql`
        SELECT id, interaction_id FROM help_photo WHERE purged_at IS NULL AND interaction_id IN (${sql.join(ids.map((x) => sql`${x}::uuid`), sql`, `)})
        ORDER BY position`)
    : [];
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    status: r.status,
    closeReason: r.close_reason,
    closeNote: r.close_note,
    category: r.category,
    product: r.product,
    quantity: Number(r.quantity),
    unit: r.unit,
    description: r.description,
    dlc: r.dlc,
    sealed: r.sealed,
    urgent: r.urgent,
    reviewWords: arr(r.review_words),
    reviewed: r.reviewed_at !== null,
    commune: `${r.commune} (${r.department})`,
    initiator: { id: r.initiator_id, pseudo: r.pseudo },
    createdAt: new Date(r.created_at).toISOString(),
    deadlineAt: new Date(r.deadline_at).toISOString(),
    activeResponses: Number(r.active),
    photos: r.status === "closed" ? [] : photos.filter((p) => p.interaction_id === r.id).map((p) => signedPhotoUrl(p.id, now)),
  }));
}

export async function moderateHelpAsCrc(c: AdminCtx, id: string, decision: "approve" | "refuse" | "remove", reason?: string) {
  assertCrc(c.actor);
  await moderateHelp(c, id, decision, reason);
}
