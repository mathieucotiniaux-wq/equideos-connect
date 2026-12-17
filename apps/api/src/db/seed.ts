/**
 * Données de démonstration autour de Loudéac (membres fictifs, aucune donnée réelle).
 * Mot de passe de tous les comptes de démo : « demo-equideos » (développement local uniquement).
 */
import { addDaysYmd, parisYmd } from "@equideos/shared";
import { createDb } from "./client";
import { seedReference } from "./reference";
import { config } from "../lib/config";
import { register, setAccountStatus } from "../services/auth";
import * as cmd from "../services/group-orders/commands";
import { postMessage, reportMessage } from "../services/conversations";
import { account } from "./schema";
import { eq } from "drizzle-orm";

const PASSWORD = "demo-equideos";
const MEMBERS = [
  { pseudo: "Lou_22", postalCode: "22600", communeInsee: "22283", firstName: "Louise", lastName: "Le Gall", phone: "0612345678", customerNumber: "C123456" },
  { pseudo: "Claire_M", postalCode: "22600", communeInsee: "22093", firstName: "Claire", lastName: "Morvan" },
  { pseudo: "Hugo.B", postalCode: "22600", communeInsee: "22370", firstName: "Hugo", lastName: "Bertho" },
  { pseudo: "Elsa_V", postalCode: "22460", firstName: "Elsa", lastName: "Vallée" },
  { pseudo: "Marc_P", postalCode: "22210", firstName: "Marc", lastName: "Péron", phone: "0698765432" },
  { pseudo: "Nina_R", postalCode: "22460", firstName: "Nina", lastName: "Robin" },
  { pseudo: "Paul_G", postalCode: "22530", firstName: "Paul", lastName: "Guégan" },
  { pseudo: "Sarah_L", postalCode: "56300", firstName: "Sarah", lastName: "Le Floch" },
  { pseudo: "Yann_K", postalCode: "22600", communeInsee: "22093", firstName: "Yann", lastName: "Kerjean" },
];

const { db, client } = createDb(config.databaseOwnerUrl(), 2);
await seedReference(db);

const ids: Record<string, string> = {};
for (const m of MEMBERS) {
  const email = `${m.pseudo.toLowerCase().replace(/[^a-z0-9]/g, "")}@demo.equideos.test`;
  await register(db, { email, password: PASSWORD, pseudo: m.pseudo, firstName: m.firstName, lastName: m.lastName, phone: m.phone, customerNumber: m.customerNumber, postalCode: m.postalCode, communeInsee: m.communeInsee, birthDate: "1985-05-14", acceptTerms: true });
  ids[m.pseudo] = await setAccountStatus(db, email, "validated", null, "données de démonstration");
}
await register(db, { email: "crc@demo.equideos.test", password: PASSWORD, pseudo: "CRC_Equideos", firstName: "Service", lastName: "Client", postalCode: "22600", birthDate: "1980-01-01", acceptTerms: true });
const crcId = await setAccountStatus(db, "crc@demo.equideos.test", "validated", null, "compte CRC de démonstration");
await db.update(account).set({ roles: ["member", "crc"] }).where(eq(account.id, crcId));

const actor = (p: string) => ({ db, actor: { accountId: ids[p]!, roles: ["member" as const] } });
const today = parisYmd(new Date());

// Saint-Caradec : recherche de participants, 285 € / 350 € HT, 4 participants.
const a = await cmd.createDraft(actor("Lou_22"), { postalCode: "22600", communeInsee: "22283", deadline: addDaysYmd(today, 26), estimateCents: 9_000, description: "Livraison à l'écurie des Prés, on se répartit les sacs à l'arrivée." });
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000);
await cmd.publish({ ...actor("Lou_22"), now: ago(240) }, a.id);
await cmd.join({ ...actor("Claire_M"), now: ago(200) }, a.id, 6_500);
await cmd.join({ ...actor("Hugo.B"), now: ago(150) }, a.id, 1_000);
await cmd.join({ ...actor("Yann_K"), now: ago(120) }, a.id, 12_000);
await postMessage({ ...actor("Lou_22"), now: ago(90) }, a.id, "Bonjour à tous ! Je réceptionne à l'écurie des Prés, route de Saint-Caradec. Livraison prévue en semaine, je vous préviens dès que c'est arrivé.");
await postMessage({ ...actor("Claire_M"), now: ago(60) }, a.id, "Merci Lou. Je pourrai passer le samedi matin, ça te va ?");
await postMessage({ ...actor("Lou_22"), now: ago(45) }, a.id, "Samedi matin c'est parfait, entre 9 h et midi.");
await postMessage({ ...actor("Yann_K"), now: ago(10) }, a.id, "Il manque 65 € pour le franco, j'en parle à ma voisine qui a aussi des chevaux.");
const rude = await postMessage({ ...actor("Hugo.B"), now: ago(8) }, a.id, "Franchement, si c'est pour attendre samedi, autant commander ailleurs. Vous êtes lents.");
await reportMessage({ ...actor("Claire_M"), now: ago(5) }, rude.id, "Ton agressif envers le groupe");

// Uzel : franco atteint, 372 € / 350 € HT, 5 participants.
const b = await cmd.createDraft(actor("Elsa_V"), { postalCode: "22460", deadline: addDaysYmd(today, 19), estimateCents: 11_000 });
await cmd.publish(actor("Elsa_V"), b.id);
for (const [p, cents] of [["Nina_R", 8_200], ["Marc_P", 6_000], ["Claire_M", 7_000], ["Paul_G", 5_000]] as const) await cmd.join(actor(p), b.id, cents);
await cmd.declarePlaced(actor("Nina_R"), b.id);

// Plémet : un seul participant, 95 € HT.
const c = await cmd.createDraft(actor("Marc_P"), { postalCode: "22210", deadline: addDaysYmd(today, 34), estimateCents: 9_500 });
await cmd.publish(actor("Marc_P"), c.id);

// Un brouillon non publié.
await cmd.createDraft(actor("Hugo.B"), { postalCode: "22600", communeInsee: "22370", deadline: addDaysYmd(today, 20), estimateCents: 15_000 });

// Deux inscriptions en attente de validation par le CRC.
for (const [pseudo, postalCode, firstName, lastName] of [["Julie_T", "22600", "Julie", "Tanguy"], ["Thomas_B", "56300", "Thomas", "Briand"]] as const)
  await register(db, { email: `${pseudo.toLowerCase().replace(/[^a-z0-9]/g, "")}@demo.equideos.test`, password: PASSWORD, pseudo, firstName, lastName, postalCode, birthDate: "1990-03-21", acceptTerms: true });

console.log(`Démo prête : ${MEMBERS.length} membres + 1 compte CRC, 4 commandes. Mot de passe : ${PASSWORD}`);
await client.end();
