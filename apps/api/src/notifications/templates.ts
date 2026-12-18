/**
 * Textes des notifications (push et e-mail). Règles : jamais de montant individuel, jamais le texte d'un message
 * de conversation, jamais d'adresse ; seulement la commune et l'identifiant EC, qui sont visibles sur la carte.
 */
import { CRC_PHONE, endOfParisDay, formatEuros, formatShortFr, parisHm } from "@equideos/shared";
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
/** Voie de recours rappelée dans chaque décision de modération (CGU « Contester une décision »). */
const CONTEST = `Vous pouvez contester cette décision pendant 6 mois depuis votre profil (« Décisions me concernant ») ou au ${CRC_PHONE}.`;
const CONTEST_PHONE = `Vous pouvez contester cette décision pendant 6 mois en appelant le service client au ${CRC_PHONE}.`;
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
      return t("Votre inscription n'a pas été validée", `Le service client n'a pas pu valider votre compte. Motif : ${motif(p.reason)}. ${CONTEST_PHONE}`, "/");
    case "account_suspended":
      return t("Votre compte est suspendu", `Le service client a suspendu votre compte. Motif : ${motif(p.reason)}. ${CONTEST}`, "/decisions");
    case "account_banned":
      return t("Votre compte est fermé", `Le service client a fermé votre compte. Motif : ${motif(p.reason)}. ${CONTEST_PHONE}`, "/");
    case "crc_message_reported":
      return p.service === "relay"
        ? t("[CRC] Message signalé (relais)", `Un message a été signalé dans une conversation de relais${at}.`, "/")
        : p.service === "help"
        ? t("[CRC] Message signalé (dépannage)", `Un message a été signalé dans une conversation de dépannage${at}.`, "/")
        : p.service === "adopt_my_foal"
        ? t("[CRC] Message signalé (Adopt my foal)", `Un message a été signalé dans une conversation Adopt my foal${at}.`, "/")
        : t(`[CRC] Message signalé ${c.ecCode}`, `Un message a été signalé dans la conversation de la commande groupée${at}.`, "/");
    case "account_inactive_warning": {
      const on = typeof p.closeOn === "string" ? ` le ${formatShortFr(new Date(p.closeOn))}` : " dans 30 jours";
      return t("Votre compte va être fermé", `Vous ne vous êtes pas connecté depuis bientôt 3 ans. Sans connexion de votre part, votre compte sera fermé${on} et vos données effacées, comme prévu par notre politique de confidentialité. Pour le garder, il suffit de vous connecter.`, "/");
    }
    case "review_received": {
      const until = typeof p.deadline === "string" ? ` avant le ${formatShortFr(new Date(p.deadline))}` : "";
      return t("Un membre vous a laissé un avis", `Laissez le vôtre${until} : les deux avis seront publiés ensemble. Sinon, le sien sera publié à cette date.`, "/avis");
    }
    case "review_published":
      return t("Vos avis sont publiés", "Vous avez écrit tous les deux : les avis de votre échange sont maintenant visibles sur vos profils.", "/profil");
    case "review_replied":
      return t("Réponse à votre avis", "Le membre à qui vous avez laissé un avis y a répondu sur son profil.", "/");
    case "review_hidden":
      return t("Votre avis a été masqué", `Le service client a masqué un avis que vous aviez laissé. Motif : ${motif(p.reason)}. ${CONTEST}`, "/decisions");
    case "crc_review_reported":
      return t("[CRC] Avis signalé", "Un membre a signalé un avis laissé sur son profil.", "/");
    case "crc_post_reported": {
      const svc = p.service === "relay" ? "de relais" : p.service === "help" ? "de dépannage" : "Adopt my foal";
      return t(`[CRC] Annonce signalée (${svc})`, `Une annonce ${svc}${at} a été signalée. Motif : ${typeof p.reason === "string" ? p.reason : "non précisé"}.`, "/");
    }
    default:
      if (event.startsWith("foal_")) return renderFoal(event, interactionId, c);
      return event.startsWith("help_") || event === "crc_help_review" ? renderHelp(event, interactionId, c) : renderRelay(event, interactionId, c);
  }
}

/** Le jour et l'heure de début d'un créneau : « 12 janv. à 18:00 ». */
const slotAt = (iso: unknown) => {
  if (typeof iso !== "string") return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : `${formatShortFr(d)} à ${parisHm(d)}`;
};

/** Trouver un relais. Jamais d'adresse ni de texte de message : la commune et la date du premier créneau seulement. */
function renderRelay(event: NotificationEvent, interactionId: string | null, c: TemplateContext): Rendered {
  const path = interactionId ? `/relais/${interactionId}` : "/";
  const at = c.commune ? ` à ${c.commune}` : "";
  const p = c.payload;
  const when = slotAt(p.firstSlotAt);
  const from = when ? ` (à partir du ${when})` : "";
  const t = (title: string, body: string, to = path): Rendered => ({ title, body, path: to });
  switch (event) {
    case "relay_urgent_nearby":
      return t("Relais urgent près de chez vous", `Un membre cherche un relais${at}${from}.`);
    case "relay_message":
      return t("Nouveau message", `Nouveau message dans une conversation de relais${at}.`, interactionId && p.responseId ? `${path}/conversation/${String(p.responseId)}` : path);
    case "relay_response":
      return t("Nouvelle réponse à votre demande", `Un membre propose d'être votre relais${at}. Échangez avec lui avant de le retenir.`);
    case "relay_selected":
      return t("Vous êtes retenu comme relais", `Confirmez votre relais${at}${from} avant le ${slotAt(p.confirmBefore)}, sinon la demande sera rouverte.`);
    case "relay_confirmed":
      return t("Votre relais est confirmé", `Votre relais${at}${from} est confirmé. Donnez l'adresse et les consignes d'accès dans la conversation privée.`);
    case "relay_declined":
      return p.timeout
        ? t("Pas de confirmation à temps", `Le candidat retenu pour votre relais${at} n'a pas confirmé à temps : choisissez une autre réponse.`)
        : t("Le candidat retenu décline", `Le candidat retenu pour votre relais${at} ne peut plus : choisissez une autre réponse.`);
    case "relay_not_retained":
      return t("Réponse non retenue", `Votre réponse à la demande de relais${at} n'a pas été retenue. Merci pour votre proposition.`);
    case "relay_changed":
      return t("Une demande de relais a changé", `La demande de relais${at} a été modifiée. Vérifiez qu'elle vous convient toujours.`);
    case "relay_reopened":
      return t("Demande de relais rouverte", `La demande de relais${at}${from} cherche de nouveau quelqu'un. Votre réponse est toujours prise en compte.`);
    case "relay_reminders":
      switch (p.kind) {
        case "no_response":
          return t("Pas encore de réponse", `Personne n'a encore répondu à votre demande de relais${at}. Élargir les créneaux ou partager la demande peut aider.`);
        case "confirm":
          return t("Pensez à confirmer", `Vous êtes retenu comme relais${at}${from}. Confirmez avant le ${slotAt(p.confirmBefore)}.`);
        case "eve":
          return t("Relais demain", `Le relais${at} commence le ${when}.`);
        case "how_did_it_go":
          return t("Le relais s'est-il bien passé ?", `Déclarez le relais${at} réalisé, ou signalez un problème.`);
        case "closed_undeclared":
          return t("Relais clôturé sans déclaration", `Le relais${at} a été clôturé automatiquement, faute de déclaration.`);
        default:
          return t("Rappel", `Votre relais${at}.`);
      }
    case "relay_done":
      return t("Relais déclaré réalisé", `Le relais${at} a été déclaré réalisé. En cas de désaccord, vous pouvez le contester pendant 7 jours.`);
    case "relay_expired":
      return t("Demande de relais expirée", `La demande de relais${at} a expiré sans relais confirmé.`);
    case "relay_cancelled":
      return t("Demande de relais annulée", `La demande de relais${at}${from} a été annulée.${p.reason ? ` Motif : ${motif(p.reason)}.` : ""}`);
    case "relay_backed_out":
      return t("Votre relais se désiste", `Votre relais${at}${from} s'est désisté. Motif : ${motif(p.reason)}. La demande est de nouveau ouverte.`);
    case "relay_contest_decided":
      return p.decision === "overturned"
        ? t("Contestation acceptée", `Le service client a examiné le relais${at} : il ne compte pas comme réalisé. Motif : ${motif(p.reason)}.`)
        : t("Contestation examinée", `Le service client a examiné le relais${at} : il reste déclaré réalisé. Motif : ${motif(p.reason)}.`);
    case "relay_late_voided":
      return t("Annulation retirée de votre compteur", `Le service client a retiré une annulation de dernière minute de votre profil. Motif : ${motif(p.reason)}.`, "/profil");
    case "crc_relay_contested":
      return t("[CRC] Relais contesté", `Un relais${at} déclaré réalisé est contesté. Motif : ${motif(p.reason)}.`, "/");
    default:
      return t("Équidéos Connect", "Vous avez une nouvelle notification.", "/");
  }
}

/** Se dépanner. Jamais de texte de message ni de contrepartie : le sens, le produit et la commune. */
function renderHelp(event: NotificationEvent, interactionId: string | null, c: TemplateContext): Rendered {
  const path = interactionId ? `/depanner/${interactionId}` : "/";
  const at = c.commune ? ` à ${c.commune}` : "";
  const p = c.payload;
  const what = typeof p.product === "string" ? ` « ${p.product} »` : "";
  const noun = p.kind === "offer" ? "offre" : "demande";
  const t = (title: string, body: string, to = path): Rendered => ({ title, body, path: to });
  switch (event) {
    case "help_urgent_nearby":
      return t("Dépannage urgent près de chez vous", `Un membre cherche${what}${at} dans les 48 h.`);
    case "help_message":
      return t("Nouveau message", `Nouveau message dans une conversation de dépannage${at}.`, interactionId && p.responseId ? `${path}/conversation/${String(p.responseId)}` : path);
    case "help_response":
      return t("Nouvelle réponse à votre annonce", `Un membre a répondu à votre ${noun}${what}${at}. Échangez avec lui dans la conversation privée.`);
    case "help_retained":
      return p.unretained
        ? t("Sélection levée", `Votre réponse à l'${noun}${what}${at} n'est plus retenue pour le moment.`)
        : t("Votre réponse est retenue", `Votre réponse à l'${noun}${what}${at} est retenue. Convenez de la remise dans la conversation privée.`);
    case "help_reminders":
      return p.reminder === "settled"
        ? t("C'est réglé ?", `Vous avez retenu une réponse à votre ${noun}${what} il y a 3 jours. Si l'échange est fait, marquez l'annonce résolue.`)
        : t("Votre annonce se termine demain", `Votre ${noun}${what} se termine demain. Prolongez-la, marquez-la résolue ou laissez-la expirer.`);
    case "help_closed":
      return t("Annonce close", `L'${noun}${what}${at} à laquelle vous avez répondu est close.`);
    case "help_expired":
      return t("Annonce expirée", `Votre ${noun}${what} a expiré. Vous pouvez la republier depuis la fiche.`);
    case "help_moderation":
      return p.decision === "approved"
        ? t("Annonce publiée", `Le service client a vérifié votre ${noun}${what} : elle est en ligne.`)
        : p.decision === "refused"
        ? t("Annonce non publiée", `Le service client n'a pas publié votre ${noun}${what}. Motif : ${motif(p.reason)}. ${CONTEST}`, "/decisions")
        : t("Annonce retirée", `Le service client a retiré votre ${noun}${what}. Motif : ${motif(p.reason)}. ${CONTEST}`, "/decisions");
    case "crc_help_review":
      return p.pending
        ? t("[CRC] Annonce à vérifier", `Une ${noun} de dépannage${what}${at} (catégorie Autre) attend votre vérification avant publication.`, "/")
        : t("[CRC] Annonce à vérifier", `Une ${noun} de dépannage${what}${at} contient un mot à vérifier : ${Array.isArray(p.words) ? p.words.join(", ") : ""}.`, "/");
    default:
      return t("Équidéos Connect", "Vous avez une nouvelle notification.", "/");
  }
}

/** Adopt my foal. Jamais de texte de message : le sens de l'annonce et la commune. */
function renderFoal(event: NotificationEvent, interactionId: string | null, c: TemplateContext): Rendered {
  const path = interactionId ? `/adopt/${interactionId}` : "/";
  const at = c.commune ? ` à ${c.commune}` : "";
  const p = c.payload;
  const label = typeof p.label === "string" ? `« ${p.label} »` : "Adopt my foal";
  const t = (title: string, body: string, to = path): Rendered => ({ title, body, path: to });
  switch (event) {
    case "foal_orphan_nearby":
      return t("Poulain orphelin près de chez vous", `Un poulain orphelin cherche une poulinière${at}. Si votre jument peut l'élever, répondez vite.`);
    case "foal_mare_nearby":
      return t("Poulinière à prêter près de chez vous", `Une poulinière qui a perdu son poulain est proposée${at}, près de votre poulain orphelin.`);
    case "foal_response":
      return t("Nouvelle réponse à votre annonce", `Un membre a répondu à votre annonce ${label}. Échangez avec lui dans la conversation privée.`);
    case "foal_proposal":
      return p.cancelled
        ? t("Proposition annulée", `La mise en relation qui vous était proposée pour l'annonce ${label}${at} a été annulée.`)
        : t("Mise en relation proposée", `On vous propose la mise en relation pour l'annonce ${label}${at}. Acceptez-la ou déclinez-la sous 12 heures.`);
    case "foal_proposal_answer":
      return p.answer === "accepted"
        ? t("Mise en relation faite", `Votre proposition pour l'annonce ${label} est acceptée. La suite se passe dans la conversation privée.`)
        : p.answer === "timeout"
        ? t("Proposition sans réponse", `Votre proposition pour l'annonce ${label} est restée sans réponse 12 heures. Vous pouvez en proposer une autre.`)
        : t("Proposition déclinée", `Votre proposition pour l'annonce ${label} n'a pas abouti. Vous pouvez proposer une autre réponse.`);
    case "foal_message":
      return t("Nouveau message", `Nouveau message dans une conversation Adopt my foal${at}.`, interactionId && p.responseId ? `${path}/conversation/${String(p.responseId)}` : path);
    case "foal_reminders":
      return p.reminder === "proposal"
        ? t("Une mise en relation vous attend", `On vous a proposé une mise en relation pour l'annonce ${label}${at}. Répondez avant qu'elle ne tombe.`)
        : t("Votre annonce se termine bientôt", `Votre annonce ${label} se termine dans moins de 12 heures. Prolongez-la si le poulain cherche toujours une poulinière.`);
    case "foal_closed":
      return t("Annonce close", `L'annonce ${label}${at} à laquelle vous avez répondu est close.`);
    case "foal_expired":
      return t("Annonce expirée", `Votre annonce ${label} a expiré. Vous pouvez la republier depuis la fiche.`);
    case "foal_moderation":
      return t("Annonce retirée", `Le service client a retiré votre annonce ${label}. Motif : ${motif(p.reason)}. ${CONTEST}`, "/decisions");
    case "message_hidden":
      return t("Votre message a été masqué", `Le service client a masqué un de vos messages, à la suite d'un signalement. Motif : ${motif(p.reason)}. ${CONTEST}`, "/decisions");
    case "moderation_contest_decided": {
      const what = typeof p.label === "string" ? p.label.toLowerCase() : "la décision";
      return p.outcome === "reversed"
        ? t("Contestation acceptée", `Après réexamen, le service client annule la décision (${what}). ${motif(p.reason)}.${String(p.kind).endsWith("_removed") || p.kind === "help_refused" ? " Vous pouvez republier votre annonce." : ""}`, "/decisions")
        : t("Contestation examinée", `Après réexamen, le service client maintient la décision (${what}). Motif : ${motif(p.reason)}. Vous pouvez aussi saisir un médiateur certifié par l'Arcom ou le juge.`, "/decisions");
    }
    case "crc_moderation_contested":
      return t("[CRC] Décision contestée", `Un membre conteste une décision (${typeof p.label === "string" ? p.label.toLowerCase() : "modération"}) ${p.channel === "app" ? "depuis l'app" : "par " + (p.channel === "phone" ? "téléphone" : "e-mail")}. À réexaminer par une autre personne que celle qui a décidé.`, "/");
    default:
      return t("Équidéos Connect", "Vous avez une nouvelle notification.", "/");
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
