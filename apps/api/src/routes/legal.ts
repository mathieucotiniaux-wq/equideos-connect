import type { FastifyPluginAsyncZod } from "fastify-type-provider-zod";
import { z } from "zod";
import { LEGAL_DOCUMENTS } from "@equideos/shared";
import type { Db } from "../db/client";
import { legalDocument } from "../services/legal";

/** Textes juridiques, lisibles sans compte (écran d'inscription, lien depuis equideos.fr). */
export const legalRoutes: FastifyPluginAsyncZod<{ db: Db }> = async (app) => {
  app.get("/legal/:document", { schema: { tags: ["Compte"], params: z.object({ document: z.enum(LEGAL_DOCUMENTS) }) } }, async (req) =>
    legalDocument(req.params.document),
  );
};
