/**
 * Données de démonstration autour de Loudéac (membres fictifs, aucune donnée réelle).
 * Mot de passe de tous les comptes de démo : « demo-equideos » (développement local uniquement).
 */
import { addDaysYmd, parisHm, parisYmd } from "@equideos/shared";
import * as relays from "../services/relays/commands";
import { postPrivateMessage } from "../services/relays/conversation";
import * as helps from "../services/help/commands";
import { postHelpMessage } from "../services/help/conversation";
import { addHelpPhoto } from "../services/help/photos";
import * as foals from "../services/foal/commands";
import { postFoalMessage } from "../services/foal/conversation";
import { writeReview } from "../services/reviews";
import { contestDecision, listMyDecisions } from "../services/moderation";
import sharp from "sharp";
import { createDb } from "./client";
import { seedReference } from "./reference";
import { config } from "../lib/config";
import { register, setAccountStatus } from "../services/auth";
import * as cmd from "../services/group-orders/commands";
import { postMessage, reportMessage } from "../services/conversations";
import { account } from "./schema";
import { eq, sql } from "drizzle-orm";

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
// « --if-empty » : la démo sur poste se relance sans dupliquer les membres.
if (process.argv.includes("--if-empty") && (await db.execute(sql`SELECT 1 FROM account LIMIT 1`)).length) {
  console.log("Données de démo déjà présentes.");
  await client.end();
  process.exit(0);
}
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
// Deuxième personne du CRC : une contestation est toujours réexaminée par quelqu'un d'autre que l'auteur de la décision.
await register(db, { email: "crc2@demo.equideos.test", password: PASSWORD, pseudo: "CRC_Anne", firstName: "Anne", lastName: "Service client", postalCode: "22600", birthDate: "1982-06-01", acceptTerms: true });
const crc2Id = await setAccountStatus(db, "crc2@demo.equideos.test", "validated", null, "compte CRC de démonstration");
await db.update(account).set({ roles: ["member", "crc"] }).where(eq(account.id, crc2Id));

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

// Trouver un relais.
/** Créneau dans `days` jours, à heure ronde (heure de Paris). */
const at = (days: number, start: string, end: string) => ({ date: addDaysYmd(today, days), start, end });
/** Demain soir, pour la demande urgente : au moins 2 h dans le futur quelle que soit l'heure du seed. */
const soon = (() => {
  const st = new Date(Date.now() + 26 * 3_600_000);
  const h = String(Math.min(21, Number(parisHm(st).slice(0, 2)))).padStart(2, "0");
  return { date: parisYmd(st), start: `${h}:00`, end: `${String(Number(h) + 1).padStart(2, "0")}:30` };
})();
// Saint-Caradec : Lou part 4 jours, deux réponses reçues.
const r1 = await relays.createRelay({ ...actor("Lou_22"), now: ago(300) }, {
  postalCode: "22600",
  communeInsee: "22283",
  tasks: ["feed_water", "health_check"],
  description: "Deux juments au pré : foin le matin et le soir, vérifier l'eau et l'état général. Elles sont calmes.",
  horseCount: 2,
  experience: "comfortable",
  constraints: "Accès par un chemin de terre, se garer avant la barrière.",
  slots: [at(3, "08:00", "08:45"), at(3, "18:00", "18:45"), at(4, "08:00", "08:45"), at(4, "18:00", "18:45"), at(5, "08:00", "08:45"), at(5, "18:00", "18:45")],
  acceptWarning: true,
});
const c1 = await relays.respond({ ...actor("Claire_M"), now: ago(200) }, r1.id, { message: "J'habite à 5 minutes et j'ai deux chevaux au pré moi aussi. Disponible matin et soir." });
await relays.respond({ ...actor("Yann_K"), now: ago(100) }, r1.id, { message: "Je peux faire les soirs, pas les matins (travail)." });
await postPrivateMessage({ ...actor("Lou_22"), now: ago(60) }, r1.id, c1.responseId, "Merci Claire ! Les juments sont faciles, vous voulez passer les voir avant ?");
await postPrivateMessage({ ...actor("Claire_M"), now: ago(40) }, r1.id, c1.responseId, "Avec plaisir, samedi matin si ça vous va.");
// Plémet : demande urgente (demain).
await relays.createRelay(actor("Marc_P"), {
  postalCode: "22210",
  tasks: ["paddock", "rug"],
  description: "Rentrer mon hongre au box le soir et lui mettre sa couverture, je suis bloqué au travail demain.",
  horseCount: 1,
  experience: "any",
  slots: [soon],
  acceptWarning: true,
});
// Uzel : relais confirmé entre Nina et Elsa.
const r3 = await relays.createRelay({ ...actor("Nina_R"), now: ago(500) }, {
  postalCode: "22460",
  tasks: ["absence_visit"],
  description: "Passer voir mes trois poneys pendant le week-end, vérifier clôture et abreuvoir.",
  horseCount: 3,
  experience: "comfortable",
  slots: [at(7, "10:00", "12:00"), at(8, "10:00", "12:00")],
  acceptWarning: true,
});
const c3 = await relays.respond({ ...actor("Elsa_V"), now: ago(400) }, r3.id, { message: "Avec plaisir, je suis à Uzel tout le week-end." });
await relays.selectResponse({ ...actor("Nina_R"), now: ago(300) }, r3.id, c3.responseId);
await relays.confirm({ ...actor("Elsa_V"), now: ago(250) }, r3.id);

// Relais passé, déclaré réalisé par Paul puis contesté par Hugo (back-office : contestations).
const hoursAgo = (h: number) => new Date(Date.now() - h * 3_600_000);
const r4 = await relays.createRelay({ ...actor("Paul_G"), now: hoursAgo(120) }, {
  postalCode: "22530",
  tasks: ["feed_water"],
  description: "Donner le grain du soir à mon cheval de retraite, il est au box.",
  horseCount: 1,
  experience: "any",
  slots: [at(-3, "18:00", "18:30")],
  acceptWarning: true,
});
const c4 = await relays.respond({ ...actor("Hugo.B"), now: hoursAgo(110) }, r4.id, { message: "Je passe tous les soirs devant, pas de souci." });
await relays.selectResponse({ ...actor("Paul_G"), now: hoursAgo(109) }, r4.id, c4.responseId);
await relays.confirm({ ...actor("Hugo.B"), now: hoursAgo(108) }, r4.id);
await relays.declareDone({ ...actor("Paul_G"), now: hoursAgo(40) }, r4.id);
await relays.contest({ ...actor("Hugo.B"), now: hoursAgo(20) }, r4.id, "Paul m'a appelé pour annuler la veille, je ne suis pas venu.");
/** Créneau d'une demi-heure qui commence dans `h` heures (heure pleine). */
const inHours = (h: number) => {
  const st = new Date(Math.ceil((Date.now() + h * 3_600_000) / 3_600_000) * 3_600_000);
  return { date: parisYmd(st), start: parisHm(st), end: parisHm(new Date(st.getTime() + 30 * 60_000)) };
};
// Désistement de dernière minute de Yann sur une demande de Sarah (back-office : annulations).
const r5 = await relays.createRelay({ ...actor("Sarah_L"), now: hoursAgo(30) }, {
  postalCode: "56300",
  tasks: ["paddock"],
  description: "Rentrer ma jument du pré le soir, licol accroché à la barrière.",
  horseCount: 1,
  experience: "comfortable",
  slots: [inHours(6)],
  acceptWarning: true,
});
const c5 = await relays.respond({ ...actor("Yann_K"), now: hoursAgo(28) }, r5.id, { message: "Je peux le faire en rentrant du travail." });
await relays.selectResponse({ ...actor("Sarah_L"), now: hoursAgo(27) }, r5.id, c5.responseId);
await relays.confirm({ ...actor("Yann_K"), now: hoursAgo(26) }, r5.id);
await relays.backOut(actor("Yann_K"), r5.id, "Ma fille est malade, je ne peux pas me déplacer.");

// Se dépanner : une offre partagée en cours d'échange, une demande urgente, une offre sans réponse, une annonce « Autre »
// en attente du CRC, une annonce avec un mot à vérifier, et un dépannage résolu (compteurs).
const h1 = await helps.createHelp({ ...actor("Claire_M"), now: hoursAgo(26) }, {
  kind: "offer", category: "feed", product: "Floconnés Équidéos, sac de 20 kg", quantity: 6, unit: "bag", dlc: addDaysYmd(today, 60), sealed: true, urgent: false,
  description: "J'ai changé d'aliment : 6 sacs fermés, stockés au sec. À récupérer à Loudéac.", postalCode: "22600", communeInsee: "22093", acceptWarning: true,
});
/** Illustration de démo (sac dessiné) : de vraies photos viendront des membres. */
const demoPhoto = (label: string, color: string) =>
  sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="#EEE9DF"/>
    <path d="M380 180 Q600 120 820 180 L880 760 Q600 820 320 760 Z" fill="${color}" stroke="#6B5A3E" stroke-width="8"/>
    <rect x="430" y="380" width="340" height="170" rx="16" fill="#FFFFFF" opacity="0.9"/>
    <text x="600" y="455" font-family="Arial" font-size="44" font-weight="bold" text-anchor="middle" fill="#1C2127">${label}</text>
    <text x="600" y="515" font-family="Arial" font-size="32" text-anchor="middle" fill="#5B6470">Illustration de démo</text></svg>`)).png().toBuffer();
await addHelpPhoto(actor("Claire_M"), h1.id, await demoPhoto("Floconnés 20 kg", "#D9B26A"));
await addHelpPhoto(actor("Claire_M"), h1.id, await demoPhoto("6 sacs fermés", "#C99A4E"));
const h1a = await helps.respondHelp({ ...actor("Hugo.B"), now: hoursAgo(24) }, h1.id, { message: "Je suis preneur de 3 sacs, je peux passer samedi.", quantity: 3 });
await helps.respondHelp({ ...actor("Yann_K"), now: hoursAgo(20) }, h1.id, { message: "Deux sacs m'arrangeraient bien, merci !", quantity: 2 });
await helps.retainHelpResponse({ ...actor("Claire_M"), now: hoursAgo(19) }, h1.id, h1a.responseId);
await postHelpMessage({ ...actor("Hugo.B"), now: hoursAgo(18) }, h1.id, h1a.responseId, "Samedi 10 h chez vous, ça vous va ?");
await postHelpMessage({ ...actor("Claire_M"), now: hoursAgo(17) }, h1.id, h1a.responseId, "Parfait, je vous donne l'adresse ici samedi matin.");

const h2 = await helps.createHelp({ ...actor("Lou_22"), now: hoursAgo(3) }, {
  kind: "request", category: "forage", product: "Foin de prairie, petites bottes", quantity: 4, unit: "bundle", urgent: true,
  description: "Ma livraison a deux jours de retard, il me manque de quoi tenir jusqu'à jeudi.", postalCode: "22600", communeInsee: "22283", acceptWarning: true,
});
await helps.respondHelp({ ...actor("Elsa_V"), now: hoursAgo(2) }, h2.id, { message: "J'ai du foin de l'an dernier, je peux vous en laisser 4 bottes.", quantity: 4 });

await helps.createHelp({ ...actor("Marc_P"), now: hoursAgo(50) }, {
  kind: "offer", category: "bedding", product: "Paille de blé", quantity: 20, unit: "bundle", urgent: false, postalCode: "22210", acceptWarning: true,
});
await helps.createHelp({ ...actor("Nina_R"), now: hoursAgo(5) }, {
  kind: "request", category: "other", product: "Seau à grain avec couvercle", quantity: 1, unit: "piece", urgent: false, postalCode: "22460", acceptWarning: true,
});
await helps.createHelp({ ...actor("Paul_G"), now: hoursAgo(8) }, {
  kind: "offer", category: "supplement", product: "Complément articulaire, seau de 3 kg", quantity: 1, unit: "bucket", dlc: addDaysYmd(today, 120), sealed: true, urgent: false,
  description: "Acheté pour un traitement de fond, finalement pas utilisé. Seau neuf et fermé.", postalCode: "22530", acceptWarning: true,
});
const h6 = await helps.createHelp({ ...actor("Sarah_L"), now: hoursAgo(200) }, {
  kind: "offer", category: "forage", product: "Enrubanné", quantity: 2, unit: "bale", urgent: false, postalCode: "56300", acceptWarning: true,
});
const h6a = await helps.respondHelp({ ...actor("Yann_K"), now: hoursAgo(190) }, h6.id, { message: "Je prends les deux balles, je viens avec le plateau." });
await helps.retainHelpResponse({ ...actor("Sarah_L"), now: hoursAgo(189) }, h6.id, h6a.responseId);
await helps.resolveHelp({ ...actor("Sarah_L"), now: hoursAgo(150) }, h6.id);

// Adopt my foal : éleveurs (structure « élevage »), un orphelin de la nuit avec une mise en relation proposée,
// une poulinière à prêter, et une mise en relation faite la semaine dernière.
for (const p of ["Claire_M", "Marc_P", "Paul_G", "Sarah_L"]) await db.execute(sql`UPDATE profile SET activities = '{breeding}' WHERE account_id = ${ids[p]!}`);
await db.execute(sql`UPDATE profile SET activities = '{leisure}' WHERE account_id = ${ids["Lou_22"]!}`);
const f1 = await foals.createFoal({ ...actor("Elsa_V"), now: hoursAgo(9) }, {
  kind: "orphan", eventDate: addDaysYmd(today, -1), sex: "female", colostrum: "yes", feeding: "Biberon de lait maternisé toutes les 2 heures", vetFollowed: true,
  size: "large", breed: "Trait breton", travel: "i_move", maxDistanceKm: 80,
  description: "Pouliche née hier soir, la jument est morte au poulinage. Vigoureuse, elle boit bien au biberon mais il lui faut une mère.", postalCode: "22460", acceptWarning: true,
});
const foalPicture = (label: string) =>
  sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="#E3F2F1"/>
    <rect x="300" y="360" width="600" height="180" rx="20" fill="#FFFFFF" opacity="0.92"/>
    <text x="600" y="445" font-family="Arial" font-size="48" font-weight="bold" text-anchor="middle" fill="#1E7F79">${label}</text>
    <text x="600" y="500" font-family="Arial" font-size="30" text-anchor="middle" fill="#5B6470">Illustration de démo</text></svg>`)).png().toBuffer();
await foals.addFoalPhoto(actor("Elsa_V"), f1.id, await foalPicture("Pouliche, 1 jour"));
const f1a = await foals.respondFoal({ ...actor("Claire_M"), now: hoursAgo(7) }, f1.id, "Ma jument a perdu son poulain avant-hier, elle a beaucoup de lait. Je suis à Loudéac, 20 km.");
await foals.respondFoal({ ...actor("Marc_P"), now: hoursAgo(5) }, f1.id, "J'ai une ponette déjà adoptante, mais elle est petite pour un trait. En secours si besoin.");
await postFoalMessage({ ...actor("Elsa_V"), now: hoursAgo(4) }, f1.id, f1a.responseId, "Merci ! Votre jument a-t-elle déjà adopté ?");
await postFoalMessage({ ...actor("Claire_M"), now: hoursAgo(3) }, f1.id, f1a.responseId, "Non, mais elle est très calme. Mon vétérinaire peut passer pour la présentation.");
await foals.proposeFoal({ ...actor("Elsa_V"), now: hoursAgo(2) }, f1.id, f1a.responseId);

await foals.createFoal({ ...actor("Paul_G"), now: hoursAgo(30) }, {
  kind: "mare", eventDate: addDaysYmd(today, -3), lactating: true, mareAge: 11, nursedBefore: "yes", vaccinated: true, dewormed: true,
  size: "medium", breed: "Cob normand", travel: "both", maxDistanceKm: 100,
  description: "Poulain mort-né il y a 3 jours. Jument douce, a déjà élevé un orphelin il y a deux ans. Encore beaucoup de lait.", postalCode: "22530", acceptWarning: true,
});

const f3 = await foals.createFoal({ ...actor("Sarah_L"), now: hoursAgo(170) }, {
  kind: "orphan", eventDate: addDaysYmd(today, -8), sex: "male", colostrum: "unknown", vetFollowed: false,
  size: "medium", travel: "other_moves", maxDistanceKm: 60,
  description: "Poulain de 2 jours, mère sans lait. Je ne peux pas le déplacer pour l'instant.", postalCode: "56300", acceptWarning: true,
});
const f3a = await foals.respondFoal({ ...actor("Yann_K"), now: hoursAgo(168) }, f3.id, "Ma jument a perdu son poulain il y a une semaine, je peux venir avec elle.");
await foals.proposeFoal({ ...actor("Sarah_L"), now: hoursAgo(167) }, f3.id, f3a.responseId);
await foals.acceptFoalProposal({ ...actor("Yann_K"), now: hoursAgo(166) }, f3.id);
await postFoalMessage({ ...actor("Sarah_L"), now: hoursAgo(100) }, f3.id, f3a.responseId, "Ça y est, elle l'a accepté ce matin. Merci encore !");

// Avis : Sarah et Yann ont écrit tous les deux (publiés) ; Claire a un avis à laisser à Lou, qui a déjà écrit le sien ;
// Sarah a un avis à laisser à Yann pour la mise en relation Adopt my foal.
await writeReview({ ...actor("Sarah_L"), now: hoursAgo(140) }, h6.id, ids["Yann_K"]!, "Venu à l'heure avec son plateau, très arrangeant. Je recommande.");
await writeReview({ ...actor("Yann_K"), now: hoursAgo(120) }, h6.id, ids["Sarah_L"]!, "Enrubanné de bonne qualité, et Sarah a même aidé au chargement. Merci !");
const h7 = await helps.createHelp({ ...actor("Lou_22"), now: hoursAgo(80) }, {
  kind: "request", category: "bedding", product: "Copeaux de bois", quantity: 3, unit: "bundle", urgent: false,
  description: "Ma livraison de litière est repoussée, il me faut de quoi tenir le week-end.", postalCode: "22600", communeInsee: "22283", acceptWarning: true,
});
const h7a = await helps.respondHelp({ ...actor("Claire_M"), now: hoursAgo(78) }, h7.id, { message: "J'ai trois ballots d'avance, passez quand vous voulez.", quantity: 3 });
await helps.retainHelpResponse({ ...actor("Lou_22"), now: hoursAgo(77) }, h7.id, h7a.responseId);
await helps.resolveHelp({ ...actor("Lou_22"), now: hoursAgo(50) }, h7.id);
await writeReview({ ...actor("Lou_22"), now: hoursAgo(30) }, h7.id, ids["Claire_M"]!, "Disponible tout de suite et ballots bien secs. Un vrai dépannage, merci Claire !");
await writeReview({ ...actor("Yann_K"), now: hoursAgo(90) }, f3.id, ids["Sarah_L"]!, "Très bon suivi, Sarah donne des nouvelles du poulain chaque semaine.");

// Marc est éleveur professionnel : mention « Professionnel » sur son profil et ses annonces.
await db.execute(sql`UPDATE profile SET professional = true WHERE account_id = ${ids["Marc_P"]!}`);

// Modération : Anne (CRC) a retiré une offre de Hugo ; Hugo conteste dans l'app. Le compte CRC de démo réexamine.
const h8 = await helps.createHelp({ ...actor("Hugo.B"), now: hoursAgo(40) }, {
  kind: "offer", category: "supplement", product: "Complément calmant, seau de 2 kg", quantity: 1, unit: "bucket", dlc: addDaysYmd(today, 90), sealed: true, urgent: false,
  description: "Seau acheté en trop, jamais servi.", postalCode: "22600", communeInsee: "22370", acceptWarning: true,
});
await helps.moderateHelp({ db, actor: { accountId: crc2Id, roles: ["member", "crc"] }, now: hoursAgo(30) }, h8.id, "remove", "Un membre signale que le seau est entamé : seuls les produits fermés peuvent être proposés.");
const [decision] = await listMyDecisions(db, ids["Hugo.B"]!);
await contestDecision({ ...actor("Hugo.B"), now: hoursAgo(20) }, decision!.id, "Le seau est bien fermé, c'est l'étiquette qui est abîmée. Je peux envoyer une photo de l'opercule.");

// Deux inscriptions en attente de validation par le CRC.
for (const [pseudo, postalCode, firstName, lastName] of [["Julie_T", "22600", "Julie", "Tanguy"], ["Thomas_B", "56300", "Thomas", "Briand"]] as const)
  await register(db, { email: `${pseudo.toLowerCase().replace(/[^a-z0-9]/g, "")}@demo.equideos.test`, password: PASSWORD, pseudo, firstName, lastName, postalCode, birthDate: "1990-03-21", acceptTerms: true });

console.log(`Démo prête : ${MEMBERS.length} membres + 2 comptes CRC (crc@ et crc2@), 4 commandes, 5 demandes de relais, 8 annonces de dépannage, 3 annonces Adopt my foal, 4 avis, 1 décision contestée. Mot de passe : ${PASSWORD}`);
await client.end();
