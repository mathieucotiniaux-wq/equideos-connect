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

  app.get(
    "/group-orders",
    { schema: { tags, querystring: z.object({ status: z.enum(GROUP_ORDER_STATUSES).optional(), q: z.string().max(60).optional() }) } },
    async (req) => ({ items: await listOrders(db, req.query) }),
  );

  /** Montants individuels : motif obligatoire, consultation tracée au journal. */
  app.get("/group-orders/:id", { schema: { tags, params: idParam, querystring: z.object({ reason }) } }, async (req) =>
    getOrderForCrc(ctx(req), req.params.id, req.query.reason),
  );
};
