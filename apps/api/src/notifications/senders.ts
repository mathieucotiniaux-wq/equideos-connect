/**
 * Canaux d'envoi. Le serveur ne dépend que de ces deux interfaces : en local, le courriel part vers Mailpit
 * et le push vers le service Expo ; en test, des faux canaux enregistrent les envois.
 */
import nodemailer from "nodemailer";

export interface PushMessage {
  to: string;
  title: string;
  body: string;
  data: { path: string };
}
/** Résultat par message, dans l'ordre d'envoi. */
export type PushTicket = { ok: true } | { ok: false; error: string; deviceGone: boolean };

export interface PushSender {
  send(messages: PushMessage[]): Promise<PushTicket[]>;
}

export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}
export interface MailSender {
  send(m: MailMessage): Promise<void>;
}

/** Service de push d'Expo (relaie vers Apple et Google). Le jeton d'accès est facultatif tant que la sécurité renforcée n'est pas activée. */
export class ExpoPushSender implements PushSender {
  constructor(
    private readonly accessToken?: string,
    private readonly endpoint = "https://exp.host/--/api/v2/push/send",
  ) {}

  async send(messages: PushMessage[]): Promise<PushTicket[]> {
    const tickets: PushTicket[] = [];
    for (let i = 0; i < messages.length; i += 100) {
      const chunk = messages.slice(i, i + 100);
      const res = await fetch(this.endpoint, {
        method: "POST",
        headers: {
          accept: "application/json",
          "content-type": "application/json",
          ...(this.accessToken ? { authorization: `Bearer ${this.accessToken}` } : {}),
        },
        body: JSON.stringify(chunk.map((m) => ({ ...m, sound: "default", channelId: "default", priority: "high" }))),
      });
      if (!res.ok) throw new Error(`Service push : HTTP ${res.status}`);
      const json = (await res.json()) as { data?: { status: string; message?: string; details?: { error?: string } }[] };
      const data = json.data ?? [];
      chunk.forEach((_, k) => {
        const t = data[k];
        if (t?.status === "ok") tickets.push({ ok: true });
        else
          tickets.push({
            ok: false,
            error: t?.details?.error ?? t?.message ?? "réponse inattendue",
            deviceGone: t?.details?.error === "DeviceNotRegistered",
          });
      });
    }
    return tickets;
  }
}

export class SmtpMailSender implements MailSender {
  private readonly transport;
  constructor(
    smtpUrl: string,
    private readonly from: string,
  ) {
    this.transport = nodemailer.createTransport(smtpUrl);
  }
  async send(m: MailMessage): Promise<void> {
    await this.transport.sendMail({ from: this.from, to: m.to, subject: m.subject, text: m.text, html: m.html });
  }
}
