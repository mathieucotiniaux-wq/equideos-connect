/**
 * Textes des notifications (push et e-mail). Règles : jamais de montant individuel, jamais le texte d'un message
 * de conversation, jamais d'adresse ; seulement la commune et l'identifiant EC, qui sont visibles sur la carte.
 */
import { CRC_PHONE, endOfParisDay, formatEuros, formatShortFr } from "@equideos/shared";
import type { NotificationEvent } from "../services/notify";

export interface TemplateContext {
  /** « Saint-Caradec (22) » ; vide si la notification ne porte pas sur une commande. */
  commune: string;
  ecCode: string;
  /** Date limite actuelle de la commande, AAAA-MM-JJ. */
  deadline: string | null;
  payload: Record<string, unknown>;
}

export interface Rendered {
  title: string;
  body: string;
  /** Chemin dans l'app, ouvert au toucher de la notification ou par le lien du courriel. */
  path: string;
}

const day = (ymd: unknown) => (typeof ymd === "string" && /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? formatShortFr(endOfParisDay(ymd)) : "");
const motif = (r: unknown) => String(r ?? "").trim().replace(/[.\s]+$/, "");
const ROLE: Record<string, string> = { receiver: "réceptionnaire", initiator: "initiateur" };

export function render(event: NotificationEvent, interactionId: string | null, c: TemplateContext): Rendered {
  const order = interactionId ? `/commander/${interactionId}` : "/";
  const at = c.commune ? ` à ${c.commune}` : "";
  const p = c.payload;
  const t = (title: string, body: string, path = order): Rendered => ({ title, body, path });
  switch (event) {
    case "new_nearby":
      return t("Nouvelle commande groupée près de chez vous", `Une commande groupée vient d'ouvrir${at}. Rejoignez-la pour partager la livraison.`);
    case "member_joined":
      return t("Un membre a rejoint votre commande", `Votre commande groupée${at} (${c.ecCode}) a un participant de plus.`);
    case "franco_reached":
      return t("Franco atteint", `La commande groupée${at} a atteint le franco. Vous pouvez passer votre commande sur equideos.fr avec l'identifiant ${c.ecCode}.`);
    case "below_threshold":
      return t("Repassée sous le franco", `Votre commande groupée${at} est repassée sous le franco : il manque ${formatEuros(Number(p.missingCents ?? 0))} HT.`);
    case "reminder_j15":
      return t("Plus que 15 jours", `La commande groupée${at} se termine le ${day(c.deadline)}. Parlez-en autour de vous pour atteindre le franco.`);
    case "reminder_eve":
      return t("Dernier jour demain", `La commande groupée${at} se termine demain. Pensez à passer votre commande sur equideos.fr (${c.ecCode}).`, `${order}/avancement`);
    case "reminder_declare":
      return t("Où en est votre commande ?", `Commande groupée${at} : déclarez votre commande passée, puis réglée, pour que le groupe avance.`, `${order}/avancement`);
    case "forced_closed":
      return t("Commande groupée clôturée", `La commande groupée${at} a été clôturée sans nouvelle de votre part. Le service client reste joignable au ${CRC_PHONE}.`);
    case "deadline_reached":
      return t("Date limite atteinte", `Les inscriptions à la commande groupée${at} sont closes. Passez votre commande sur equideos.fr (${c.ecCode}) puis déclarez-la.`, `${order}/avancement`);
    case "completed":
      return t("Tout le monde a réglé", `Tous les participants de la commande groupée${at} ont réglé. Prochaine étape : la livraison.`);
    case "delivered":
      return t("Livraison effectuée", `La livraison de la commande groupée${at} est arrivée chez le réceptionnaire. Organisez la récupération dans la conversation.`, `${order}/conversation`);
    case "expired":
      return t("Commande groupée expirée", `La commande groupée${at} n'a pas atteint le franco à temps. Vous pouvez en créer ou en rejoindre une autre.`);
    case "expired_paid":
      return t("Commande groupée expirée", `La commande groupée${at} n'a pas atteint le franco, mais vous avez déjà réglé. Le service client vous propose une solution au ${CRC_PHONE}.`);
    case "order_cancelled":
      return t("Commande groupée annulée", `L'initiateur a annulé la commande groupée${at}.${p.reason ? ` Motif : ${String(p.reason)}` : ""}`);
    case "role_proposed":
      return t("On vous propose un rôle", `On vous propose d'être ${ROLE[String(p.role)] ?? "responsable"} de la commande groupée${at}. Répondez depuis la fiche.`);
    case "role_answered":
      return t(
        p.accepted ? "Proposition acceptée" : "Proposition refusée",
        `Votre proposition de ${ROLE[String(p.role)] ?? "rôle"} pour la commande groupée${at} a été ${p.accepted ? "acceptée" : "refusée"}.`,
      );
    case "receiver_left":
      return t("Le réceptionnaire s'est retiré", `Vous redevenez réceptionnaire de la commande groupée${at}. Vous pouvez proposer le rôle à un autre participant.`);
    case "extension_requested":
      return t("Report de la date limite", `L'initiateur propose de repousser la commande groupée${at} au ${day(p.deadline)}. Votre accord est nécessaire.`);
    case "extension_reminder":
      return t("Votre avis sur le report", `Vous n'avez pas encore répondu à la demande de report de la commande groupée${at}.`);
    case "extension_accepted":
      return t("Date limite repoussée", `Tous les participants ont accepté : la commande groupée${at} se termine désormais le ${day(p.deadline)}.`);
    case "extension_rejected":
      return t("Report refusé", `La date limite de la commande groupée${at} ne change pas.`);
    case "participant_cancelled":
      return t("Un participant a annulé", `Un participant a annulé sa commande dans la commande groupée${at}.`);
    case "new_message":
      return t("Nouveau message", `Nouveau message dans la conversation de la commande groupée${at}.`, `${order}/conversation`);
    case "crc_forced_close":
      return t(`[CRC] Clôture forcée ${c.ecCode}`, `${Number(p.undeclared ?? 0)} participant(s) sans déclaration dans la commande groupée${at}.`);
    case "crc_late_cancellation":
      return t(`[CRC] Annulation tardive ${c.ecCode}`, `La commande groupée${at} a été annulée pendant les commandes en cours. Motif : ${String(p.reason ?? "")}`);
    case "crc_totals_mismatch":
      return t("[CRC] Écart de cumuls", `Contrôle nocturne : écart sur ${Array.isArray(p.orders) ? p.orders.length : 0} commande(s).`, "/");
    case "account_validated":
      return t(
        p.reactivated ? "Votre compte est de nouveau actif" : "Bienvenue sur Équidéos Connect",
        p.reactivated
          ? "Le service client a réactivé votre compte. Vous pouvez de nouveau utiliser tous les services."
          : "Votre compte a été validé par le service client Équidéos. Vous pouvez rejoindre ou créer une commande groupée près de chez vous.",
        "/",
      );
    case "account_refused":
      return t("Votre inscription n'a pas été validée", `Le service client n'a pas pu valider votre compte. Motif : ${motif(p.reason)}. Pour en parler : ${CRC_PHONE}.`, "/");
    case "account_suspended":
      return t("Votre compte est suspendu", `Le service client a suspendu votre compte. Motif : ${motif(p.reason)}. Pour en parler : ${CRC_PHONE}.`, "/");
    case "account_banned":
      return t("Votre compte est fermé", `Le service client a fermé votre compte. Motif : ${motif(p.reason)}. Pour en parler : ${CRC_PHONE}.`, "/");
    case "crc_message_reported":
      return t(`[CRC] Message signalé ${c.ecCode}`, `Un message a été signalé dans la conversation de la commande groupée${at}.`, "/");
  }
}

/** Courriel en texte brut et en HTML très simple (lisible partout, sans image distante ni pisteur). */
export function renderEmail(r: Rendered, opts: { pseudo: string; appUrl: string }) {
  const url = `${opts.appUrl.replace(/\/$/, "")}${r.path}`;
  const footer =
    "Vous recevez ce courriel car vous êtes membre d'Équidéos Connect. " +
    "Choisissez quelles notifications vous recevez par courriel dans l'app, rubrique Profil. " +
    `Service client Équidéos : ${CRC_PHONE}.`;
  const text = `Bonjour ${opts.pseudo},\n\n${r.body}\n\nOuvrir dans l'app : ${url}\n\n—\n${footer}\n`;
  const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const html = `<!doctype html><html lang="fr"><body style="margin:0;background:#FBFBF9;font-family:Arial,Helvetica,sans-serif;color:#1C2127">
<div style="max-width:560px;margin:0 auto;padding:24px">
<p style="font-size:14px;color:#A35400;font-weight:bold;margin:0 0 16px">Équidéos Connect</p>
<div style="background:#fff;border:1px solid #E3E5E8;border-radius:12px;padding:20px">
<h1 style="font-size:20px;margin:0 0 12px">${esc(r.title)}</h1>
<p style="font-size:16px;line-height:1.5;margin:0 0 8px">Bonjour ${esc(opts.pseudo)},</p>
<p style="font-size:16px;line-height:1.5;margin:0 0 20px">${esc(r.body)}</p>
<a href="${esc(url)}" style="display:inline-block;background:#ED8B00;color:#1C2127;font-weight:bold;text-decoration:none;padding:12px 20px;border-radius:8px">Ouvrir dans l'app</a>
</div>
<p style="font-size:12px;line-height:1.5;color:#5B6470;margin:16px 0 0">${esc(footer)}</p>
</div></body></html>`;
  return { subject: r.title, text, html };
}
