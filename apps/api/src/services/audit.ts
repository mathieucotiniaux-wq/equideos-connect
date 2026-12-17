import { auditLog } from "../db/schema";
import type { Tx } from "../db/client";

export interface AuditEntry {
  actorId: string | null;
  actorRole: string;
  entityType: string;
  entityId: string;
  action: string;
  before?: unknown;
  after?: unknown;
  reason?: string | null;
  requestId?: string | null;
}

/** Chaque changement de statut, de montant ou de date laisse une ligne ici (ajout seulement). */
export async function audit(tx: Tx, e: AuditEntry): Promise<void> {
  await tx.insert(auditLog).values({
    actorId: e.actorId,
    actorRole: e.actorRole,
    entityType: e.entityType,
    entityId: e.entityId,
    action: e.action,
    before: (e.before ?? null) as never,
    after: (e.after ?? null) as never,
    reason: e.reason ?? null,
    requestId: e.requestId ?? null,
  });
}
