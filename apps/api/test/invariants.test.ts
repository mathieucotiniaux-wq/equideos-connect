/**
 * Invariants : des suites d'actions tirées au hasard ne doivent jamais casser les règles toujours vraies
 * (cumul = somme, une seule participation active par membre, zone et seuil inchangés).
 */
import { describe, expect, it } from "vitest";
import * as fc from "fast-check";
import { eq, sql } from "drizzle-orm";
import { groupOrder } from "../src/db/schema";
import * as cmd from "../src/services/group-orders/commands";
import { computeTotals } from "../src/services/group-orders/core";
import { sweep } from "../src/jobs/sweep";
import { AppError } from "../src/lib/errors";
import { makeMember, setupDb, T0, type Member } from "./helpers";

const { db, ownerDb } = setupDb();

type Step =
  | { kind: "join" | "edit"; who: number; cents: number; confirm: boolean }
  | { kind: "withdraw"; who: number; confirm: boolean }
  | { kind: "placed" | "paid"; who: number }
  | { kind: "cancel_mine"; who: number }
  | { kind: "sweep"; days: number };

const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ kind: fc.constantFrom("join" as const, "edit" as const), who: fc.nat(4), cents: fc.integer({ min: 1, max: 30_000 }), confirm: fc.boolean() }),
  fc.record({ kind: fc.constant("withdraw" as const), who: fc.nat(4), confirm: fc.boolean() }),
  fc.record({ kind: fc.constantFrom("placed" as const, "paid" as const), who: fc.nat(4) }),
  fc.record({ kind: fc.constant("cancel_mine" as const), who: fc.nat(4) }),
  fc.record({ kind: fc.constant("sweep" as const), days: fc.integer({ min: 0, max: 40 }) }),
);

describe("invariants de Commander ensemble", () => {
  it("restent vrais après n'importe quelle suite d'actions", async () => {
    await fc.assert(
      fc.asyncProperty(fc.array(step, { minLength: 5, maxLength: 25 }), async (steps) => {
        await ownerDb.execute(sql`TRUNCATE notification, idempotency_key, deadline_extension_vote, deadline_extension, role_proposal, group_order_participation, participation, group_order, interaction, audit_log, consent, session, profile, private_identity, block, notification_preference, account CASCADE`);
        const members: Member[] = [];
        for (let i = 0; i < 5; i++) members.push(await makeMember(db, `Membre_${i}`));
        const { id } = await cmd.createDraft({ db, actor: members[0]!.actor, now: T0 }, { postalCode: "22600", deadline: "2027-01-30", estimateCents: 5_000 });
        await cmd.publish({ db, actor: members[0]!.actor, now: T0 }, id);
        const frozen = await db.select().from(groupOrder).where(eq(groupOrder.interactionId, id));
        let now = T0;
        for (const s of steps) {
          const c = (who: number) => ({ db, actor: members[who]!.actor, now });
          try {
            if (s.kind === "join") await cmd.join(c(s.who), id, s.cents);
            else if (s.kind === "edit") await cmd.editEstimate(c(s.who), id, s.cents, s.confirm);
            else if (s.kind === "withdraw") await cmd.withdraw(c(s.who), id, s.confirm);
            else if (s.kind === "placed") await cmd.declarePlaced(c(s.who), id);
            else if (s.kind === "paid") await cmd.declarePaid(c(s.who), id);
            else if (s.kind === "cancel_mine") await cmd.cancelMyOrder(c(s.who), id, "changement de plan");
            else if (s.kind === "sweep") {
              now = new Date(now.getTime() + s.days * 86_400_000);
              await sweep(db, now);
            }
          } catch (e) {
            if (!(e instanceof AppError)) throw e; // seuls les refus métier sont attendus
          }
          const [o] = await db.select().from(groupOrder).where(eq(groupOrder.interactionId, id));
          const t = await computeTotals(db, id);
          expect([o!.totalCents, o!.placedCents, o!.paidCents, o!.participantCount]).toEqual([t.totalCents, t.placedCents, t.paidCents, t.participantCount]);
          expect([o!.ecCode, o!.zoneId, o!.thresholdCents]).toEqual([frozen[0]!.ecCode, frozen[0]!.zoneId, frozen[0]!.thresholdCents]);
          const dup = await db.execute(sql`SELECT account_id FROM participation WHERE interaction_id = ${id}
            AND status IN ('interested','placed','paid') GROUP BY account_id HAVING count(*) > 1`);
          expect(dup.length).toBe(0);
          if (o!.status === "franco_reached") expect(o!.totalCents).toBeGreaterThanOrEqual(o!.thresholdCents);
          if (o!.status === "seeking") expect(o!.totalCents).toBeLessThan(o!.thresholdCents);
        }
      }),
      { numRuns: 25 },
    );
  }, 240_000);
});
