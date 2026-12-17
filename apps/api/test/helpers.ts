import { sql } from "drizzle-orm";
import { afterAll, beforeEach } from "vitest";
import { createDb, type Db } from "../src/db/client";
import { seedReference } from "../src/db/reference";
import { register, setAccountStatus } from "../src/services/auth";
import type { Actor } from "../src/services/actor";
import { TEST_APP_URL, TEST_OWNER_URL } from "./env";

process.env.NODE_ENV = "test";

/** Le serveur tourne avec le rôle applicatif (droits réduits) ; la remise à zéro utilise le propriétaire. */
export function setupDb() {
  const owner = createDb(TEST_OWNER_URL, 2);
  const app = createDb(TEST_APP_URL, 5);
  beforeEach(async () => {
    const tables = await owner.db.execute<{ tablename: string }>(
      sql`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename NOT IN ('spatial_ref_sys')`,
    );
    await owner.db.execute(sql.raw(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`));
    await seedReference(owner.db);
  });
  afterAll(async () => {
    await owner.client.end();
    await app.client.end();
  });
  return { ownerDb: owner.db, db: app.db };
}

export interface Member {
  id: string;
  email: string;
  pseudo: string;
  actor: Actor;
}

/** Postaux de démo : 22600 Loudéac/Saint-Caradec/Trévé, 22460 Uzel, 22210 Plémet, 38000 Grenoble (zone 3), 20000 Ajaccio (zone 4). */
export async function makeMember(db: Db, pseudo: string, postalCode = "22600", opts: { validate?: boolean; communeInsee?: string; crc?: boolean } = {}): Promise<Member> {
  const email = `${pseudo.toLowerCase().replace(/[^a-z0-9]/g, "")}@test.local`;
  await register(db, { email, password: "mot-de-passe-test", pseudo, firstName: "Prénom", lastName: "Nom", postalCode, communeInsee: opts.communeInsee, birthDate: "1990-02-03", acceptTerms: true });
  const id = opts.validate === false ? (await db.execute<{ id: string }>(sql`SELECT id FROM account WHERE email = ${email}`))[0]!.id : await setAccountStatus(db, email, "validated", null);
  if (opts.crc) await db.execute(sql`UPDATE account SET roles = '{member,crc}' WHERE id = ${id}`);
  return { id, email, pseudo, actor: { accountId: id, roles: opts.crc ? ["member", "crc"] : ["member"] } };
}

export const DAY = 86_400_000;
/** Une horloge de test : les actions reçoivent `now` explicitement. */
export const T0 = new Date("2027-01-04T09:00:00Z");
export const at = (days: number, from: Date = T0) => new Date(from.getTime() + days * DAY);
