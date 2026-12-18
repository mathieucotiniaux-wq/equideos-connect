import { exportAccount } from "../services/account-export";
import { audit } from "../services/audit";
import { decideReviewReport, listReviewReports } from "../services/reviews";
import { decidePostReport, listPostReports } from "../services/post-reports";
import { decideContestation, listModeration, recordContestForMember } from "../services/moderation";
import { adminContestBody, contestDecisionBody } from "@equideos/shared";
import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { ACCOUNT_STATUSES, GROUP_ORDER_STATUSES } from "@equideos/shared";
import type { Db } from "../db/client";
import { requireMember } from "../plugins/auth";
import { registerIdempotency } from "../plugins/idempotency";
import {
  allowedAccountDecisions,
  assertCrc,
  dashboard,
  decideAccount,
  decideReport,
  getAccount,
  getOrderForCrc,
  listAccounts,
  listOrders,
  listReports,
  setCustomerVerified,
} from "../services/admin";
import { decideContest, listContests, listLateCancellations, voidLateCancellation } from "../services/admin-relays";
import { listHelpForCrc, moderateHelpAsCrc } from "../services/admin-help";
import { foalRemoveBody, francoGridBody, helpModerationBody } from "@equideos/shared";
import { cancelUpcomingFranco, francoOverview, publishFrancoGrid } from "../services/admin-franco";
import { listFoalForCrc } from "../services/foal/queries";
import { removeFoal } from "../services/foal/commands";

const idParam = z.object({ id: z.uuid() });
const tags = ["Back-office CRC"];
const reason = z.string().trim().min(5, "Motif trop court").max(500);

/** Routes du back-office : toutes réservées aux rôles crc et admin (403 sinon). */
export const adminRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app, { db }) => {
  registerIdempotency(app, db);
  app.addHook("preHandler", async (req) => {
    assertCrc(requireMember(req));
  });
  const ctx = (req: Parameters<typeof requireMember>[0]) => ({ db, actor: requireMember(req), requestId: req.id });

  app.get("/dashboard", { schema: { tags } }, async () => dashboard(db));

  app.get(
    "/accounts",
    { schema: { tags, querystring: z.object({ status: z.enum(ACCOUNT_STATUSES).optional(), q: z.string().max(100).optional() }) } },
    async (req) => ({ items: await listAccounts(db, req.query) }),
  );

  app.get("/accounts/:id", { schema: { tags, params: idParam } }, async (req) => {
    const a = await getAccount(db, req.params.id);
    return { ...a, allowedDecisions: a.id === req.auth!.accountId ? [] : allowedAccountDecisions(a.status) };
  });

  app.post(
    "/accounts/:id/status",
    { schema: { tags, params: idParam, body: z.object({ status: z.enum(ACCOUNT_STATUSES), reason: reason.optional() }) } },
    async (req) => {
      await decideAccount(ctx(req), req.params.id, req.body.status, req.body.reason);
      const a = await getAccount(db, req.params.id);
      return { ...a, allowedDecisions: allowedAccountDecisions(a.status) };
    },
  );

  /** Export RGPD d'un compte (demande d'accès faite au service client) : motif obligatoire, tracé au journal. */
  app.get("/accounts/:id/export", { schema: { tags, params: idParam, querystring: z.object({ reason }) } }, async (req, reply) => {
    const c = ctx(req);
    assertCrc(c.actor);
    await audit(db, { actorId: c.actor.accountId, actorRole: "crc", entityType: "account", entityId: req.params.id, action: "account_exported", reason: req.query.reason, requestId: req.id });
    reply.header("content-disposition", 'attachment; filename="export-compte.json"');
    return exportAccount(db, req.params.id);
  });

  app.post(
    "/accounts/:id/customer",
    { schema: { tags, params: idParam, body: z.object({ verified: z.boolean(), reason: reason.optional() }) } },
    async (req) => {
      await setCustomerVerified(ctx(req), req.params.id, req.body.verified, req.body.reason);
      const a = await getAccount(db, req.params.id);
      return { ...a, allowedDecisions: a.id === req.auth!.accountId ? [] : allowedAccountDecisions(a.status) };
    },
  );

  app.get("/reports", { schema: { tags, querystring: z.object({ state: z.enum(["open", "handled"]).default("open") }) } }, async (req) => ({
    items: await listReports(db, { open: req.query.state === "open" }),
  }));

  app.post(
    "/reports/:id/decision",
    { schema: { tags, params: idParam, body: z.object({ decision: z.enum(["hide", "dismiss"]), reason }) } },
    async (req) => {
      await decideReport(ctx(req), req.params.id, req.body.decision, req.body.reason);
      return { ok: true };
    },
  );

  /* Annonces signalées (relais, dépannage, Adopt my foal) */
  app.get("/post-reports", { schema: { tags, querystring: z.object({ state: z.enum(["open", "handled"]).default("open") }) } }, async (req) => ({
    items: await listPostReports(db, { open: req.query.state === "open" }),
  }));
  app.post(
    "/post-reports/:id/decision",
    { schema: { tags, params: idParam, body: z.object({ decision: z.enum(["remove", "dismiss"]), reason }) } },
    async (req) => {
      await decidePostReport(ctx(req), req.params.id, req.body.decision, req.body.reason);
      return { ok: true };
    },
  );

  /* Avis signalés par la personne visée */
  app.get("/review-reports", { schema: { tags, querystring: z.object({ state: z.enum(["open", "handled"]).default("open") }) } }, async (req) => ({
    items: await listReviewReports(db, { open: req.query.state === "open" }),
  }));
  // Décisions de modération et contestations (réexamen par une autre personne que celle qui a décidé)
  app.get("/moderation", { schema: { tags, querystring: z.object({ state: z.enum(["open", "closed", "all"]).default("open") }) } }, async (req) => ({
    items: await listModeration(ctx(req), req.query.state),
  }));
  app.post("/moderation/:id/contest", { schema: { tags, params: idParam, body: adminContestBody } }, async (req) => {
    await recordContestForMember(ctx(req), req.params.id, req.body.text, req.body.channel);
    return { ok: true };
  });
  app.post("/moderation/:id/decision", { schema: { tags, params: idParam, body: contestDecisionBody } }, async (req) => {
    await decideContestation(ctx(req), req.params.id, req.body.outcome, req.body.reason);
    return { ok: true };
  });

  app.post(
    "/review-reports/:id/decision",
    { schema: { tags, params: idParam, body: z.object({ decision: z.enum(["hide", "dismiss"]), reason }) } },
    async (req) => {
      await decideReviewReport(ctx(req), req.params.id, req.body.decision, req.body.reason);
      return { ok: true };
    },
  );

  app.get(
    "/group-orders",
    { schema: { tags, querystring: z.object({ status: z.enum(GROUP_ORDER_STATUSES).optional(), q: z.string().max(60).optional() }) } },
    async (req) => ({ items: await listOrders(db, req.query) }),
  );

  /** Montants individuels : motif obligatoire, consultation tracée au journal. */
  app.get("/group-orders/:id", { schema: { tags, params: idParam, querystring: z.object({ reason }) } }, async (req) =>
    getOrderForCrc(ctx(req), req.params.id, req.query.reason),
  );

  /* Trouver un relais */
  app.get("/relays/contests", { schema: { tags, querystring: z.object({ state: z.enum(["open", "handled"]).default("open") }) } }, async (req) => ({
    items: await listContests(db, { open: req.query.state === "open" }),
  }));
  app.post(
    "/relays/:id/contest-decision",
    { schema: { tags, params: idParam, body: z.object({ decision: z.enum(["upheld", "overturned"]), reason }) } },
    async (req) => {
      await decideContest(ctx(req), req.params.id, req.body.decision, req.body.reason);
      return { ok: true };
    },
  );
  app.get(
    "/late-cancellations",
    { schema: { tags, querystring: z.object({ include_voided: z.enum(["true", "false"]).default("false").transform((v) => v === "true"), account_id: z.uuid().optional() }) } },
    async (req) => ({ items: await listLateCancellations(db, { includeVoided: req.query.include_voided, accountId: req.query.account_id }) }),
  );
  app.post("/late-cancellations/:id/void", { schema: { tags, params: idParam, body: z.object({ reason }) } }, async (req) => {
    await voidLateCancellation(ctx(req), req.params.id, req.body.reason);
    return { ok: true };
  });

  /* Se dépanner : file de modération */
  app.get("/help", { schema: { tags, querystring: z.object({ state: z.enum(["queue", "open", "closed"]).default("queue") }) } }, async (req) => ({
    items: await listHelpForCrc(db, req.query.state),
  }));
  app.post("/help/:id/moderation", { schema: { tags, params: idParam, body: helpModerationBody } }, async (req) => {
    await moderateHelpAsCrc(ctx(req), req.params.id, req.body.decision, req.body.reason);
    return { ok: true };
  });

  /* Adopt my foal : annonces publiées ou closes, retrait avec motif (vente, ou annonce hors sujet) */
  app.get("/foals", { schema: { tags, querystring: z.object({ state: z.enum(["open", "closed"]).default("open") }) } }, async (req) => ({
    items: await listFoalForCrc(db, req.query.state),
  }));
  app.post("/foals/:id/remove", { schema: { tags, params: idParam, body: foalRemoveBody } }, async (req) => {
    await removeFoal(ctx(req), req.params.id, req.body.reason);
    return { ok: true };
  });

  /* Grille de franco : versions datées, les commandes déjà créées gardent leur seuil */
  app.get("/franco", { schema: { tags } }, async () => francoOverview(db));
  app.post("/franco", { schema: { tags, body: francoGridBody } }, async (req, reply) => reply.code(201).send(await publishFrancoGrid(ctx(req), req.body)));
  app.post("/franco/:id/cancel", { schema: { tags, params: idParam, body: z.object({ reason }) } }, async (req) => {
    await cancelUpcomingFranco(ctx(req), req.params.id, req.body.reason);
    return { ok: true };
  });
};
