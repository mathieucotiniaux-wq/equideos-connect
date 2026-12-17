/**
 * Envoi réel des notifications : push sur tous les appareils, courriel, appareils disparus, nouvelles tentatives,
 * comptes suspendus, notifications trop anciennes, réglages du membre et textes sans montant individuel.
 */
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { eq, sql } from "drizzle-orm";
import { MEMBER_NOTIFICATION_EVENTS } from "@equideos/shared";
import { buildApp } from "../src/app";
import { notification, session } from "../src/db/schema";
import { dispatchPending, MAX_ATTEMPTS, type Channels } from "../src/notifications/dispatch";
import type { MailMessage, PushMessage, PushTicket } from "../src/notifications/senders";
import { render, renderEmail } from "../src/notifications/templates";
import * as cmd from "../src/services/group-orders/commands";
import { EVENTS, notify, type NotificationEvent } from "../src/services/notify";
import { makeMember, setupDb, T0, type Member } from "./helpers";

const { db } = setupDb();
/** Horloge des envois : maintenant (les notifications sont datées par la base à l'heure réelle). */
const BASE = new Date(Date.now() + 1000);
const minutes = (n: number) => new Date(BASE.getTime() + n * 60_000);

function fakeChannels(opts: { pushResult?: (m: PushMessage) => PushTicket; mailFails?: boolean } = {}) {
  const pushed: PushMessage[] = [];
  const mailed: MailMessage[] = [];
  const ch: Channels = {
    appUrl: "https://app.test",
    push: {
      send: async (ms) => {
        pushed.push(...ms);
        return ms.map((m) => opts.pushResult?.(m) ?? { ok: true });
      },
    },
    mail: {
      send: async (m) => {
        if (opts.mailFails) throw new Error("SMTP indisponible");
        mailed.push(m);
      },
    },
  };
  return { ch, pushed, mailed };
}

async function device(m: Member, token: string) {
  await db.insert(session).values({
    accountId: m.id,
    tokenHash: randomBytes(16).toString("hex"),
    pushToken: token,
    expiresAt: new Date(T0.getTime() + 30 * 86_400_000),
  });
}

async function orderFor(m: Member) {
  const { id } = await cmd.createDraft({ db, actor: m.actor, now: T0 }, { postalCode: "22600", communeInsee: "22283", deadline: "2027-01-30", estimateCents: 9_000 });
  await cmd.publish({ db, actor: m.actor, now: T0 }, id);
  return id;
}

const stored = async (accountId: string, event: string) =>
  (await db.select().from(notification).where(sql`${notification.accountId} = ${accountId} AND ${notification.event} = ${event}`))[0]!;

/** Les notifications créées par la commande elle-même (publication…) ne gênent pas : on vide la boîte avant chaque scénario. */
const clearOutbox = () => db.execute(sql`UPDATE notification SET push_status = 'skipped', email_status = 'none'`);

describe("envoi push", () => {
  it("envoie sur chaque appareil du membre, avec le chemin de la fiche, sans montant", async () => {
    const lou = await makeMember(db, "Lou_22");
    const id = await orderFor(lou);
    await clearOutbox();
    await device(lou, "ExponentPushToken[telephone]");
    await device(lou, "ExponentPushToken[tablette]");
    await notify(db, [lou.id], "franco_reached", { interactionId: id, payload: { ecCode: "EC-TEST01" } });
    const { ch, pushed } = fakeChannels();
    const report = await dispatchPending(db, ch, minutes(1));
    expect(report).toMatchObject({ claimed: 1, pushSent: 1 });
    expect(pushed.map((p) => p.to).sort()).toEqual(["ExponentPushToken[tablette]", "ExponentPushToken[telephone]"]);
    expect(pushed[0]).toMatchObject({ title: "Franco atteint", data: { path: `/commander/${id}` } });
    expect(pushed[0]!.body).toContain("Saint-Caradec (22)");
    expect(pushed[0]!.body).not.toMatch(/\d+ ?€/);
    expect(await stored(lou.id, "franco_reached")).toMatchObject({ pushStatus: "sent", attempts: 1 });
    // Relancé, il ne renvoie rien.
    expect((await dispatchPending(db, ch, minutes(2))).claimed).toBe(0);
  });

  it("sans appareil : « no_device » ; appareil disparu : jeton effacé", async () => {
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    await device(claire, "ExponentPushToken[ancien]");
    await notify(db, [lou.id, claire.id], "new_message", { payload: { ecCode: "EC-TEST01" } });
    const { ch } = fakeChannels({ pushResult: () => ({ ok: false, error: "DeviceNotRegistered", deviceGone: true }) });
    await dispatchPending(db, ch, minutes(1));
    expect((await stored(lou.id, "new_message")).pushStatus).toBe("no_device");
    expect((await stored(claire.id, "new_message")).pushStatus).toBe("no_device");
    const [s] = await db.select().from(session).where(eq(session.accountId, claire.id));
    expect(s!.pushToken).toBeNull();
  });
});

describe("envoi par courriel", () => {
  it("envoie un courriel lisible, avec lien vers l'app et sans montant individuel", async () => {
    const lou = await makeMember(db, "Lou_22");
    const id = await orderFor(lou);
    await clearOutbox();
    await notify(db, [lou.id], "expired_paid", { interactionId: id, payload: { ecCode: "EC-TEST01" } });
    const { ch, mailed } = fakeChannels();
    const report = await dispatchPending(db, ch, minutes(1));
    expect(report.emailSent).toBe(1);
    expect(mailed[0]).toMatchObject({ to: lou.email, subject: "Commande groupée expirée" });
    expect(mailed[0]!.text).toContain("Bonjour Lou_22");
    expect(mailed[0]!.text).toContain(`https://app.test/commander/${id}`);
    expect(mailed[0]!.text).toContain("02\u00a096\u00a028\u00a036\u00a098");
    expect(mailed[0]!.html).not.toContain("<script");
    expect(mailed[0]!.text).not.toContain("9000");
  });

  it("réessaie après 2, 4, 8, 16 minutes puis abandonne à la 5e tentative", async () => {
    const lou = await makeMember(db, "Lou_22");
    await notify(db, [lou.id], "expired_paid", { payload: { ecCode: "EC-TEST01" } });
    const { ch } = fakeChannels({ mailFails: true });
    await dispatchPending(db, ch, minutes(0));
    let n = await stored(lou.id, "expired_paid");
    expect(n).toMatchObject({ emailStatus: "pending", attempts: 1 });
    expect(n.lastError).toContain("SMTP indisponible");
    expect(n.nextAttemptAt!.getTime()).toBe(minutes(2).getTime());
    expect((await dispatchPending(db, ch, minutes(1))).claimed).toBe(0); // pas avant l'heure
    let t = 2;
    for (let attempt = 2; attempt <= MAX_ATTEMPTS; attempt++) {
      await dispatchPending(db, ch, minutes(t));
      t += 2 ** attempt;
    }
    n = await stored(lou.id, "expired_paid");
    expect(n).toMatchObject({ emailStatus: "failed", attempts: MAX_ATTEMPTS, nextAttemptAt: null });
  });
});

describe("garde-fous", () => {
  it("un compte suspendu ne reçoit rien ; une notification de plus de 48 h n'est plus envoyée", async () => {
    const lou = await makeMember(db, "Lou_22");
    const claire = await makeMember(db, "Claire_M");
    await device(lou, "ExponentPushToken[lou]");
    await notify(db, [lou.id], "franco_reached", { payload: { ecCode: "EC-TEST01" } });
    await db.execute(sql`UPDATE account SET status = 'suspended' WHERE id = ${lou.id}`);
    await notify(db, [claire.id], "franco_reached", { payload: { ecCode: "EC-TEST01" } });
    await db.execute(sql`UPDATE notification SET created_at = ${minutes(-49 * 60).toISOString()}::timestamptz WHERE account_id = ${claire.id}`);
    const { ch, pushed } = fakeChannels();
    const report = await dispatchPending(db, ch, minutes(0));
    expect(report).toMatchObject({ skipped: 1, expired: 1 });
    expect(pushed).toHaveLength(0);
    expect((await stored(claire.id, "franco_reached")).pushStatus).toBe("expired");
  });

  it("chaque événement a un texte, sans gabarit vide", () => {
    for (const event of Object.keys(EVENTS) as NotificationEvent[]) {
      const r = render(event, "00000000-0000-7000-8000-000000000000", { commune: "Uzel (22)", ecCode: "EC-TEST01", deadline: "2027-01-30", payload: { deadline: "2027-02-10", role: "receiver", accepted: true, missingCents: 6500, orders: ["x"], undeclared: 2, reason: "Motif" } });
      expect(r.title.length, event).toBeGreaterThan(3);
      expect(r.body, event).not.toMatch(/undefined|NaN|\$\{/);
      const mail = renderEmail(r, { pseudo: "Lou_22", appUrl: "https://app.test/" });
      expect(mail.text).toContain("https://app.test/");
    }
  });
});

describe("réglages du membre", () => {
  it("coupe un canal pour un événement ; les notifications verrouillées restent envoyées", async () => {
    const app = await buildApp({ db, logger: false, rateLimit: false });
    const lou = await makeMember(db, "Lou_22");
    const token = (await app.inject({ method: "POST", url: "/v1/auth/login", payload: { email: lou.email, password: "mot-de-passe-test" } })).json().token;
    const auth = { authorization: `Bearer ${token}` };
    const before = (await app.inject({ method: "GET", url: "/v1/me/notification-preferences", headers: auth })).json().items;
    expect(before).toHaveLength(MEMBER_NOTIFICATION_EVENTS.length);
    expect(before.find((x: { event: string }) => x.event === "franco_reached")).toMatchObject({ push: true, email: false, locked: false });
    const res = await app.inject({
      method: "PUT",
      url: "/v1/me/notification-preferences",
      headers: auth,
      payload: { items: [{ event: "franco_reached", push: false, email: true }, { event: "expired_paid", push: false, email: false }] },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().items.find((x: { event: string }) => x.event === "expired_paid")).toMatchObject({ push: true, email: true, locked: true });
    await notify(db, [lou.id], "franco_reached", { payload: {} });
    await notify(db, [lou.id], "expired_paid", { payload: {} });
    expect(await stored(lou.id, "franco_reached")).toMatchObject({ pushStatus: "skipped", emailStatus: "pending" });
    expect(await stored(lou.id, "expired_paid")).toMatchObject({ pushStatus: "pending", emailStatus: "pending" });
    await app.close();
  });
});
