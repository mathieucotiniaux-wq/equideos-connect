/**
 * Textes juridiques servis à l'app et accords des membres (table consent, une ligne par version acceptée).
 * Un membre dont le dernier accord ne porte pas sur la version en vigueur doit accepter la nouvelle version.
 */
import { readFileSync } from "node:fs";
import { and, eq, sql } from "drizzle-orm";
import { LEGAL_DOCUMENTS, LEGAL_TITLES, LEGAL_VERSIONS, type LegalDocument } from "@equideos/shared";
import { consent } from "../db/schema";
import type { Db } from "../db/client";
import { audit } from "./audit";

const TEXTS: Record<LegalDocument, string> = {
  cgu: readFileSync(new URL("../legal/cgu.md", import.meta.url), "utf8"),
  privacy: readFileSync(new URL("../legal/privacy.md", import.meta.url), "utf8"),
};

export const legalDocument = (doc: LegalDocument) => ({ document: doc, title: LEGAL_TITLES[doc], version: LEGAL_VERSIONS[doc], markdown: TEXTS[doc] });

/** Documents dont la version en vigueur n'a pas encore été acceptée par le membre. */
export async function pendingDocuments(db: Db, accountId: string): Promise<LegalDocument[]> {
  const rows = await db.execute<{ document: string; version: string }>(sql`
    SELECT document, version FROM consent WHERE account_id = ${accountId}`);
  return LEGAL_DOCUMENTS.filter((d) => !rows.some((r) => r.document === d && r.version === LEGAL_VERSIONS[d]));
}

export async function acceptDocuments(db: Db, accountId: string, documents: LegalDocument[], now: Date = new Date()): Promise<void> {
  await db.transaction(async (tx) => {
    for (const d of new Set(documents)) {
      const [done] = await tx.select({ id: consent.id }).from(consent).where(and(eq(consent.accountId, accountId), eq(consent.document, d), eq(consent.version, LEGAL_VERSIONS[d])));
      if (done) continue;
      await tx.insert(consent).values({ accountId, document: d, version: LEGAL_VERSIONS[d], acceptedAt: now });
      await audit(tx, { actorId: accountId, actorRole: "member", entityType: "account", entityId: accountId, action: "legal_accepted", after: { document: d, version: LEGAL_VERSIONS[d] } });
    }
  });
}
